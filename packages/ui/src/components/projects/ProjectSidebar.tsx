import { clsx } from "clsx";
import {
  Archive,
  FilePlus,
  FileText,
  FolderGit2,
  House,
  MessageSquarePlus,
  Plus,
  Settings,
  Target,
  Trash2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode, Ref } from "react";

import { threadNeedsAttention } from "@agentforge/common/attention";
import logoUrl from "../../assets/logo.svg";
import { relativeTime } from "../../lib/relativeTime";
import { threadStatusView } from "../../lib/threadStatus";
import { useStore } from "../../store";
import type { Project, ProjectDocSummary, Thread } from "../../types";
import { IconButton } from "../layout/IconButton";
import { serverStatusView } from "../servers/serverStatus";

interface ProjectCounts {
  live: number;
  attention: number;
}

function useCountsByProject(): Map<string, ProjectCounts> {
  const threads = useStore((s) => s.threads);
  return useMemo(() => {
    const counts = new Map<string, ProjectCounts>();
    for (const thread of threads) {
      const entry = counts.get(thread.projectId) ?? { attention: 0, live: 0 };
      entry.live += 1;
      if (threadNeedsAttention(thread)) {
        entry.attention += 1;
      }
      counts.set(thread.projectId, entry);
    }
    return counts;
  }, [threads]);
}

function ThreadRow({ thread }: { thread: Thread }) {
  const active = useStore((s) => s.activeThreadId === thread.id);
  const openThread = useStore((s) => s.openThread);
  const handleClick = useCallback(() => openThread(thread.id), [openThread, thread.id]);
  const status = threadStatusView(thread);
  return (
    <button
      className={clsx(
        "w-full flex items-center gap-2 h-7 pl-8 pr-3 text-left transition-colors",
        active ? "bg-selected text-fg-strong" : "text-fg-muted hover:bg-hover hover:text-fg",
      )}
      onClick={handleClick}
      title={`${thread.title} · ${thread.initiative ? "Coordinator · " : ""}${status.label}`}
    >
      <span className="w-4 flex justify-center flex-shrink-0">
        {thread.initiative ? (
          <Target
            size={16}
            className={status.dot === "status-dot-idle" ? "text-accent" : status.text}
          />
        ) : (
          <span className={status.dot} />
        )}
      </span>
      <span
        className={clsx("truncate flex-1 min-w-0", thread.unread && "text-fg-strong font-medium")}
      >
        {thread.title}
      </span>
      <span className="text-xs text-fg-faint flex-shrink-0">{relativeTime(thread.updatedAt)}</span>
    </button>
  );
}

function ProjectThreads({ projectId }: { projectId: string }) {
  const allThreads = useStore((s) => s.threads);
  const threads = useMemo(
    () => allThreads.filter((t) => t.projectId === projectId),
    [allThreads, projectId],
  );
  return (
    <div>
      {threads.map((thread) => (
        <ThreadRow key={thread.id} thread={thread} />
      ))}
    </div>
  );
}

function DocRow({ doc }: { doc: ProjectDocSummary }) {
  const active = useStore((s) => s.activeDocId === doc.id);
  const openDoc = useStore((s) => s.openDoc);
  const handleClick = useCallback(() => openDoc(doc.projectId, doc.id), [openDoc, doc]);
  return (
    <button
      className={clsx(
        "w-full flex items-center gap-2 h-7 pl-8 pr-3 text-left transition-colors",
        active ? "bg-selected text-fg-strong" : "text-fg-muted hover:bg-hover hover:text-fg",
      )}
      onClick={handleClick}
      title={doc.title}
    >
      <FileText size={16} className="shrink-0 text-fg-faint" />
      <span className="truncate flex-1 min-w-0">{doc.title}</span>
      <span className="text-xs text-fg-faint flex-shrink-0">{relativeTime(doc.updatedAt)}</span>
    </button>
  );
}

const NO_DOCS: ProjectDocSummary[] = [];

function ProjectDocList({ projectId }: { projectId: string }) {
  const docs = useStore((s) => s.docsByProject[projectId] ?? NO_DOCS);
  const fetchDocs = useStore((s) => s.fetchDocs);
  useEffect(() => {
    void fetchDocs(projectId);
  }, [fetchDocs, projectId]);
  return (
    <div>
      {docs.map((doc) => (
        <DocRow key={doc.id} doc={doc} />
      ))}
    </div>
  );
}

function CountBadge({ counts }: { counts: ProjectCounts }) {
  return (
    <span className="flex items-center gap-2 flex-shrink-0 text-xs">
      {counts.attention > 0 && (
        <span className="flex items-center gap-1 text-danger" title="Needs attention">
          <span className="status-dot-error" />
          {counts.attention}
        </span>
      )}
      {counts.live > 0 && <span className="text-fg-faint">{counts.live}</span>}
    </span>
  );
}

function RowAction({
  title,
  danger,
  disabled,
  onClick,
  children,
}: {
  title: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: (e: MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <button
      className={clsx(
        "text-fg-faint transition-colors disabled:opacity-40",
        danger ? "hover:text-danger" : "hover:text-accent",
      )}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {children}
    </button>
  );
}

function SidebarRow({
  selected,
  onSelect,
  icon: Icon,
  label,
  title,
  counts,
  onRemove,
  onCreateDoc,
  onNewThread,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: LucideIcon;
  label: string;
  title?: string;
  counts: ProjectCounts;
  onRemove?: () => void;
  onCreateDoc?: () => void;
  onNewThread?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);

  const handleRemove = useCallback(
    (e: MouseEvent) => {
      e.stopPropagation();
      if (!confirming) {
        setConfirming(true);
        return;
      }
      setConfirming(false);
      onRemove?.();
    },
    [confirming, onRemove],
  );
  const handleCreateDoc = useCallback(
    (e: MouseEvent) => {
      e.stopPropagation();
      onCreateDoc?.();
    },
    [onCreateDoc],
  );
  const handleNewThread = useCallback(
    (e: MouseEvent) => {
      e.stopPropagation();
      onNewThread?.();
    },
    [onNewThread],
  );
  const handleMouseLeave = useCallback(() => setConfirming(false), []);
  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect();
      }
    },
    [onSelect],
  );

  return (
    <div
      role="button"
      tabIndex={0}
      className={clsx(
        "group flex items-center gap-2 h-8 px-3 cursor-pointer select-none transition-colors",
        selected ? "bg-selected text-fg-strong" : "text-fg-muted hover:bg-hover hover:text-fg",
      )}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
      onMouseLeave={handleMouseLeave}
      title={title}
    >
      <Icon size={16} strokeWidth={1.5} className="flex-shrink-0" />
      <span className="truncate flex-1 min-w-0">{label}</span>
      {confirming ? (
        <button
          className="tag text-danger bg-danger-soft hover:bg-danger/25 transition-colors flex-shrink-0"
          onClick={handleRemove}
          title="Stops this project's agents, removes its worktrees and forgets its threads. The repo is untouched."
        >
          Remove
        </button>
      ) : (
        <>
          <span className={clsx(onRemove && "group-hover:hidden")}>
            <CountBadge counts={counts} />
          </span>
          {onRemove && (
            <span className="hidden group-hover:flex items-center gap-2 flex-shrink-0">
              {onNewThread && (
                <RowAction title="New thread" onClick={handleNewThread}>
                  <MessageSquarePlus size={16} strokeWidth={1.5} />
                </RowAction>
              )}
              {onCreateDoc && (
                <RowAction title="New document" onClick={handleCreateDoc}>
                  <FilePlus size={16} strokeWidth={1.5} />
                </RowAction>
              )}
              <RowAction title="Remove project" danger onClick={handleRemove}>
                <Trash2 size={16} strokeWidth={1.5} />
              </RowAction>
            </span>
          )}
        </>
      )}
    </div>
  );
}

function ProjectRow({ project, counts }: { project: Project; counts: ProjectCounts }) {
  // Highlighted while its overview fills the content pane, not while one of its threads does.
  const selected = useStore(
    (s) =>
      s.selectedProjectId === project.id && s.activeThreadId === null && s.activeDocId === null,
  );
  // Its threads stay listed while it is selected or while one of them is open.
  const expanded = useStore(
    (s) =>
      s.selectedProjectId === project.id ||
      s.threads.some((t) => t.id === s.activeThreadId && t.projectId === project.id),
  );
  const selectProject = useStore((s) => s.selectProject);
  const removeProject = useStore((s) => s.removeProject);
  const onSelect = useCallback(() => selectProject(project.id), [selectProject, project.id]);
  const onRemove = useCallback(() => void removeProject(project.id), [removeProject, project.id]);
  const openNewThread = useStore((s) => s.openNewThread);
  const onNewThread = useCallback(
    () => openNewThread({ projectId: project.id }),
    [openNewThread, project.id],
  );
  const createDoc = useStore((s) => s.createDoc);
  const onCreateDoc = useCallback(() => void createDoc(project.id), [createDoc, project.id]);

  return (
    <>
      <SidebarRow
        selected={selected}
        onSelect={onSelect}
        icon={FolderGit2}
        label={project.name}
        title={project.localPath}
        counts={counts}
        onRemove={onRemove}
        onCreateDoc={onCreateDoc}
        onNewThread={onNewThread}
      />
      {expanded && (
        <>
          <ProjectThreads projectId={project.id} />
          <ProjectDocList projectId={project.id} />
        </>
      )}
    </>
  );
}

const NO_COUNTS: ProjectCounts = { attention: 0, live: 0 };

export function ProjectSidebar({
  settingsButton,
  onOpenArchive,
}: {
  settingsButton: Ref<HTMLButtonElement>;
  onOpenArchive: () => void;
}) {
  const projects = useStore((s) => s.projects);
  const servers = useStore((s) => s.servers);
  const projectsByServer = useStore((s) => s.projectsByServer);
  const allSelected = useStore(
    (s) => s.selectedProjectId === null && s.activeThreadId === null && s.activeDocId === null,
  );
  const selectProject = useStore((s) => s.selectProject);
  const addProject = useStore((s) => s.addProject);
  const openSettings = useStore((s) => s.openSettings);
  const countsByProject = useCountsByProject();

  const selectAll = useCallback(() => selectProject(null), [selectProject]);
  const handleAdd = useCallback(() => void addProject(), [addProject]);

  const totals = useMemo(() => {
    const sum = { attention: 0, live: 0 };
    for (const c of countsByProject.values()) {
      sum.attention += c.attention;
      sum.live += c.live;
    }
    return sum;
  }, [countsByProject]);

  return (
    <aside className="w-60 flex-shrink-0 flex flex-col border-r border-line bg-sidebar overflow-hidden">
      <div className="app-titlebar flex items-center gap-2 h-10 pr-3 border-b border-line flex-shrink-0">
        <img src={logoUrl} alt="" className="size-6" />
        <span className="text-sm font-semibold text-fg-strong">AgentForge</span>
      </div>
      <SidebarRow
        selected={allSelected}
        onSelect={selectAll}
        icon={House}
        label="Home"
        counts={totals}
      />
      <div className="flex items-center justify-between h-8 px-3 border-y border-line flex-shrink-0">
        <span className="section-label">Projects</span>
        {/* The welcome page offers this while there are no projects. */}
        {projects.length > 0 && (
          <button
            className="text-fg-faint hover:text-accent transition-colors"
            onClick={handleAdd}
            title="Add project"
          >
            <Plus size={16} />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto">
        {servers.length > 1
          ? servers.map((server) => {
              const status = serverStatusView(server);
              return (
                <section key={server.id} aria-label={server.name}>
                  <div
                    className="flex h-7 items-center gap-2 px-3 pt-2"
                    title={`${server.address ?? "This computer"} · ${status.label}`}
                  >
                    <span className={status.dot} />
                    <span className="section-label truncate">{server.name}</span>
                  </div>
                  {(projectsByServer[server.id] ?? []).map((project) => (
                    <ProjectRow
                      key={project.id}
                      project={project}
                      counts={countsByProject.get(project.id) ?? NO_COUNTS}
                    />
                  ))}
                </section>
              );
            })
          : projects.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                counts={countsByProject.get(project.id) ?? NO_COUNTS}
              />
            ))}
      </nav>

      <div className="flex items-center gap-1 h-10 px-2 flex-shrink-0 border-t border-line">
        <IconButton
          icon={Settings}
          label="Settings"
          onClick={openSettings}
          buttonRef={settingsButton}
        />
        <IconButton icon={Archive} label="Archived threads" onClick={onOpenArchive} />
      </div>
    </aside>
  );
}
