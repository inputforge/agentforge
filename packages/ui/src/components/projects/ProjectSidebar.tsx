import { clsx } from "clsx";
import {
  AlarmClock,
  ChevronRight,
  CircleCheck,
  CornerDownRight,
  File,
  FileText,
  Files,
  MessageSquarePlus,
  Pin,
  PinOff,
  Plus,
  Target,
  Undo2,
  X,
} from "lucide-react";
import { memo, useCallback, useId, useMemo, useState } from "react";

import { threadIsResting, threadNeedsAttention } from "@agentforge/common/attention";
import { threadTree } from "@agentforge/common/threadTree";
import { clearThreadFilter, useThreadFilter } from "../../hooks/useThreadFilter";
import { threadStatusView } from "../../lib/threadStatus";
import { useStore } from "../../store";
import type { FileArtifact, Project, ProjectDocSummary, ProjectThread } from "../../types";
import { IconButton } from "../layout/IconButton";
import { SidebarItem } from "../layout/SidebarItem";
import { SidebarFold, useSidebarDisclosure } from "../layout/SidebarSection";
import { restBlocker } from "../../lib/threadRest";
import { ThreadCommands } from "../thread/ThreadCommands";
import { ThreadTitleEditor } from "../thread/ThreadTitleEditor";
import { ActionMenu } from "../ui/ActionMenu";
import { ContextMenu, useContextMenu } from "../ui/ContextMenu";
import { ProjectActions } from "./ProjectActions";
import { ProjectMark } from "./ProjectMark";

type Output = ProjectDocSummary | FileArtifact;
const REVEALED =
  "flex w-0 shrink-0 overflow-hidden opacity-0 group-focus-within:w-6 group-focus-within:opacity-100 group-hover:w-6 group-hover:opacity-100 [&>button]:size-6";

const ThreadRow = memo(function ThreadRow({
  thread,
  depth,
}: {
  thread: ProjectThread;
  depth: number;
}) {
  const active = useStore((s) => !s.newThreadPreset && s.activeThreadId === thread.id);
  const openThread = useStore((s) => s.openThread);
  const open = useCallback(() => openThread(thread.id), [openThread, thread.id]);
  const status = threadStatusView(thread);
  const idle = status.dot === "status-dot-idle";
  const menu = useContextMenu();
  const [renaming, setRenaming] = useState(false);
  const startRename = useCallback(() => setRenaming(true), []);
  const finishRename = useCallback(() => setRenaming(false), []);
  const organize = useStore((s) => s.organizeThread);
  const settled = thread.settledAt !== undefined;
  const settle = useCallback(
    () => void organize(thread.id, { settled: !settled }),
    [organize, thread.id, settled],
  );
  const pin = useCallback(
    () => void organize(thread.id, { pinned: !thread.pinned }),
    [organize, thread.id, thread.pinned],
  );
  const blocker = restBlocker(thread);
  if (renaming) {
    return (
      <div className="flex h-9 items-center px-4">
        <ThreadTitleEditor thread={thread} done={finishRename} />
      </div>
    );
  }
  return (
    <>
      <SidebarItem
        onContextMenu={menu.open}
        action={
          <>
            <IconButton
              icon={thread.pinned ? PinOff : Pin}
              label={thread.pinned ? "Unpin" : "Pin"}
              onClick={pin}
            />
            <IconButton
              icon={settled ? Undo2 : CircleCheck}
              label={settled ? "Unsettle" : (blocker ?? "Settle")}
              disabled={!settled && blocker !== undefined}
              onClick={settle}
            />
            <ActionMenu label={`More for ${thread.title}`}>
              {(close) => <ThreadCommands thread={thread} rename={startRename} close={close} />}
            </ActionMenu>
          </>
        }
        label={thread.title}
        depth={depth}
        active={active}
        emphasis={thread.unread}
        onOpen={open}
        title={`${thread.title} · ${thread.initiative ? "Coordinator · " : ""}${status.label}`}
        status={idle ? undefined : status.label}
        updatedAt={thread.updatedAt}
      >
        {thread.initiative ? (
          <Target size={16} className={idle ? "text-fg-faint" : status.text} />
        ) : !idle ? (
          <span className={status.dot} />
        ) : thread.pinned ? (
          <Pin size={12} className="text-fg-faint" />
        ) : (
          depth > 0 && <CornerDownRight size={12} className="text-fg-faint" />
        )}
      </SidebarItem>
      <ContextMenu label={`Actions for ${thread.title}`} menu={menu}>
        {(close) => <ThreadCommands thread={thread} rename={startRename} close={close} />}
      </ContextMenu>
    </>
  );
});

const OutputRow = memo(function OutputRow({
  item,
  duplicate,
}: {
  item: Output;
  duplicate: boolean;
}) {
  const active = useStore((s) => !s.newThreadPreset && s.activeOutput?.id === item.id);
  const openOutput = useStore((s) => s.openOutput);
  const file = "path" in item;
  const name = file ? item.path : item.title;
  const source = file && name !== item.title ? `${item.author} · ${name}` : item.author;
  const Icon = file ? File : FileText;
  const open = useCallback(
    () => openOutput({ projectId: item.projectId, id: item.id, kind: file ? "file" : "document" }),
    [openOutput, item.projectId, item.id, file],
  );
  return (
    <SidebarItem
      label={item.title}
      active={active}
      depth={1}
      title={duplicate ? `${name} · ${item.author} · Revision ${item.revision}` : name}
      detail={duplicate ? source : undefined}
      onOpen={open}
      updatedAt={item.updatedAt}
    >
      <Icon size={16} className="text-fg-faint" />
    </SidebarItem>
  );
});

interface Group {
  project: Project;
  titleMatch: boolean;
  threads: ProjectThread[];
  outputs: Output[];
  attention: number;
}

function ProjectGroup({ group, searching }: { group: Group; searching: boolean }) {
  const { project, titleMatch, threads, outputs, attention } = group;
  const selected = useStore(
    (s) =>
      !s.newThreadPreset &&
      s.selectedProjectId === project.id &&
      !s.activeThreadId &&
      !s.activeOutput,
  );
  const destination = useStore((s) =>
    s.selectedProjectId === project.id
      ? (s.activeThreadId ?? s.activeOutput?.id ?? project.id)
      : undefined,
  );
  const activeOutput = useStore((s) =>
    s.selectedProjectId === project.id ? s.activeOutput?.id : undefined,
  );
  const select = useStore((s) => s.selectProject);
  const error = useStore((s) => s.outputErrors[project.id]);
  const fetchOutputs = useStore((s) => s.fetchOutputs);
  const { expanded, change, toggle, onNavigate } = useSidebarDisclosure(
    `project.${project.id}`,
    destination,
  );
  const contentId = useId();
  const { tree, snoozed, settled } = useMemo(() => {
    const active = threads.filter((thread) => !threadIsResting(thread));
    return {
      tree: threadTree([
        ...active.filter((thread) => thread.pinned),
        ...active.filter((thread) => !thread.pinned),
      ]),
      snoozed: threads.filter((thread) => thread.snoozedUntil !== undefined),
      settled: threads.filter((thread) => thread.settledAt !== undefined),
    };
  }, [threads]);
  const restingIn = (group: ProjectThread[]) => group.find(({ id }) => id === destination)?.id;
  const titleCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { title } of outputs) counts.set(title, (counts.get(title) ?? 0) + 1);
    return counts;
  }, [outputs]);
  const current = useStore((s) => s.selectedProjectId === project.id);
  const openNewThread = useStore((s) => s.openNewThread);
  const compose = useCallback(
    () => openNewThread({ projectId: project.id }),
    [openNewThread, project.id],
  );
  const openProject = useCallback(() => {
    change(true);
    select(project.id);
  }, [change, select, project.id]);
  const retry = useCallback(() => void fetchOutputs(project.id), [fetchOutputs, project.id]);
  const open = searching || expanded;
  return (
    <div className="mb-2">
      <div
        className={clsx(
          "group flex h-9 items-center px-4 hover:bg-hover focus-within:bg-hover",
          selected && "bg-fg/10",
        )}
      >
        <button
          type="button"
          data-sidebar-group=""
          data-sidebar-item={titleMatch ? "" : undefined}
          aria-current={selected ? "page" : undefined}
          title={project.localPath}
          onClick={openProject}
          className="flex h-full min-w-0 flex-1 items-center gap-2 text-left font-medium text-fg hover:text-fg-strong"
        >
          <ProjectMark project={project} />
          <span className="truncate">{project.name}</span>
        </button>
        {attention > 0 && (
          <span className="mr-1 text-xs text-attention" title={`${attention} need attention`}>
            {attention}
          </span>
        )}
        <span className={clsx(REVEALED, "has-aria-expanded:w-6 has-aria-expanded:opacity-100")}>
          <ProjectActions project={project} />
        </span>
        <span className={current ? "flex w-6 shrink-0 [&>button]:size-6" : REVEALED}>
          <IconButton
            icon={MessageSquarePlus}
            label={`New thread in ${project.name}`}
            onClick={compose}
          />
        </span>
        {!searching && (
          <button
            type="button"
            className="flex h-7 min-w-6 items-center justify-end gap-1 rounded text-fg-faint hover:text-fg"
            aria-label={`${open ? "Collapse" : "Expand"} ${project.name}`}
            aria-controls={contentId}
            aria-expanded={open}
            onClick={toggle}
          >
            {!open && <span className="text-xs">{tree.length}</span>}
            <ChevronRight size={12} className={clsx(open && "rotate-90")} />
          </button>
        )}
      </div>
      <div id={contentId} hidden={!open} onClick={onNavigate}>
        {open &&
          tree.map(({ thread, depth }) => (
            <ThreadRow key={thread.id} thread={thread} depth={depth} />
          ))}
        {error && (
          <button
            type="button"
            title={error}
            className="btn-ghost ml-10 text-xs text-danger"
            onClick={retry}
          >
            Retry loading artifacts
          </button>
        )}
        {open && (
          <>
            <SidebarFold
              id={`snoozed.${project.id}`}
              label="Snoozed"
              icon={AlarmClock}
              count={snoozed.length}
              destination={restingIn(snoozed)}
              searching={searching}
            >
              {snoozed.map((thread) => (
                <ThreadRow key={thread.id} thread={thread} depth={1} />
              ))}
            </SidebarFold>
            <SidebarFold
              id={`settled.${project.id}`}
              label="Settled"
              icon={CircleCheck}
              count={settled.length}
              destination={restingIn(settled)}
              searching={searching}
            >
              {settled.map((thread) => (
                <ThreadRow key={thread.id} thread={thread} depth={1} />
              ))}
            </SidebarFold>
            <SidebarFold
              id={`artifacts.${project.id}`}
              label="Artifacts"
              icon={Files}
              count={outputs.length}
              destination={activeOutput}
              searching={searching}
            >
              {outputs.map((item) => (
                <OutputRow
                  key={item.id}
                  item={item}
                  duplicate={(titleCounts.get(item.title) ?? 0) > 1}
                />
              ))}
            </SidebarFold>
          </>
        )}
      </div>
    </div>
  );
}

/** Group the flattened fleet once. Search uses project and thread titles plus
 * artifact summaries, so it never has to open a transcript or download a file. */
export function ProjectSection({ query }: { query: string }) {
  const projects = useStore((s) => s.projects);
  const threads = useStore((s) => s.threads);
  const docs = useStore((s) => s.docsByProject);
  const files = useStore((s) => s.filesByProject);
  const errors = useStore((s) => s.outputErrors);
  const addProject = useStore((s) => s.addProject);
  const filter = useThreadFilter((s) => s.filter);
  const filtered = filter !== "All threads";
  const searching = !!query || filtered;
  const openNewThread = useStore((s) => s.openNewThread);
  const start = useCallback(
    () =>
      openNewThread({
        projectId: useStore.getState().selectedProjectId ?? undefined,
        prompt: query,
      }),
    [openNewThread, query],
  );
  const add = useCallback(() => void addProject(), [addProject]);

  // Incoming thread activity should never have to re-sort files and documents.
  const outputsByProject = useMemo(() => {
    const outputs = new Map<string, Output[]>();
    for (const { id } of projects) {
      const items = [...(docs[id] ?? []), ...(files[id] ?? [])];
      outputs.set(
        id,
        items.toSorted((a, b) => b.updatedAt - a.updatedAt),
      );
    }
    return outputs;
  }, [projects, docs, files]);
  const groups = useMemo(() => {
    const byProject = new Map<string, Group>();
    const matches = (text: string) => text.toLocaleLowerCase().includes(query.toLocaleLowerCase());
    for (const project of projects) {
      const titleMatch = !query || matches(project.name);
      const items = filtered ? [] : (outputsByProject.get(project.id) ?? []);
      const outputs = titleMatch
        ? items
        : items.filter((item) => matches(item.title) || ("path" in item && matches(item.path)));
      byProject.set(project.id, { project, titleMatch, outputs, threads: [], attention: 0 });
    }
    for (const thread of threads) {
      const group = byProject.get(thread.projectId);
      if (!group || (!group.titleMatch && !matches(thread.title))) continue;
      const attention = threadNeedsAttention(thread);
      if (
        (filter === "Needs attention" && !attention) ||
        (filter === "Running" && thread.status !== "running")
      )
        continue;
      group.threads.push(thread);
      if (attention) group.attention += 1;
    }
    return Array.from(byProject.values()).filter(
      (group) =>
        (!filtered && (group.titleMatch || errors[group.project.id])) ||
        group.threads.length ||
        group.outputs.length,
    );
  }, [projects, threads, query, filter, filtered, outputsByProject, errors]);

  if (!projects.length) return null;
  const loading = !filtered && projects.some(({ id }) => !errors[id] && (!docs[id] || !files[id]));
  return (
    <section aria-label="Projects">
      {filtered && (
        <button
          type="button"
          className="btn-ghost mb-1 ml-2 text-accent"
          aria-label="Clear thread filter"
          onClick={clearThreadFilter}
        >
          {filter} <X size={12} />
        </button>
      )}
      {groups.map((group) => (
        <ProjectGroup key={group.project.id} group={group} searching={searching} />
      ))}
      {!groups.length && !loading && (
        <p role="status" className="px-4 py-3 text-fg-muted">
          No matches
        </p>
      )}
      {query && (
        <button
          type="button"
          data-sidebar-item=""
          className="sidebar-row pl-4 text-fg-muted hover:bg-hover hover:text-fg"
          onClick={start}
        >
          <span className="flex w-5 shrink-0 justify-center">
            <MessageSquarePlus size={16} className="text-fg-faint" />
          </span>
          <span className="truncate">Start “{query}”</span>
        </button>
      )}
      {!searching && (
        <button
          type="button"
          className="sidebar-row pl-4 text-fg-muted hover:bg-hover hover:text-fg"
          onClick={add}
        >
          <span className="flex w-5 justify-center">
            <Plus size={16} className="text-fg-faint" />
          </span>
          Add project
        </button>
      )}
    </section>
  );
}
