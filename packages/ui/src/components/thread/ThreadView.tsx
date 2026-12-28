import { clsx } from "clsx";
import { ArrowLeft, ClipboardList, ListChecks } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";

import { useSidebarOverlay } from "../../hooks/useSidebarOverlay";
import { PANELS } from "../../lib/threadPanels";
import { threadStatusView } from "../../lib/threadStatus";
import {
  isPinned,
  PANEL_ORDER,
  panelsIn,
  visiblePanel,
  selectActiveThread,
  useStore,
} from "../../store";
import type { ThreadPanel } from "../../store";
import type { ProjectThread } from "../../types";
import { PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { ProjectMark } from "../projects/ProjectMark";
import { ActionMenu } from "../ui/ActionMenu";
import { MenuDivider } from "../ui/MenuGroup";
import { IconButton } from "../layout/IconButton";
import { SplitHandle } from "../layout/SplitHandle";
import { InitiativeHandoffs } from "../overview/InitiativeHandoffs";
import { InitiativeOverview } from "./InitiativeOverview";
import { ThreadCommands } from "./ThreadCommands";
import { ThreadTitleEditor } from "./ThreadTitleEditor";
import { ThreadChat } from "./ThreadChat";
import { ThreadDiffTab } from "./ThreadDiffTab";
import { ThreadShell } from "./ThreadShell";
import { ThreadDock } from "./ThreadDock";
import { MetadataToggle, ThreadMetadata } from "./ThreadMetadata";
import { ThreadArtifacts } from "./ThreadOutputs";
import { SubagentPanel } from "./SubagentPanel";
import { useSubagents } from "../../hooks/useSubagents";
import { ThreadTasks } from "./ThreadTasks";

const WORKER_PANELS: readonly ThreadPanel[] = ["tasks", "diff", "shell"];
const COORDINATOR_PANELS: readonly ThreadPanel[] = ["initiative", "tasks"];
const WORKTREE_COORDINATOR_PANELS: readonly ThreadPanel[] = ["initiative", ...WORKER_PANELS];

function availablePanels(thread: ProjectThread): readonly ThreadPanel[] {
  if (!thread.initiative) {
    return ["subagents", "artifacts", ...WORKER_PANELS];
  }
  return thread.mode === "worktree" ? WORKTREE_COORDINATOR_PANELS : COORDINATOR_PANELS;
}

function PanelToggle({
  panel,
  available,
}: {
  panel: ThreadPanel;
  available: readonly ThreadPanel[];
}) {
  const layout = useStore((s) => s.threadLayout);
  const dock = layout.dockOf[panel];
  const pinned = useStore((s) => isPinned(s.sidebarLayout, "right"));
  const rightOpen = useStore((s) => s.sidebarOverlay === "right");
  const overlay = dock === "right" && !pinned;
  const active =
    (!overlay || rightOpen) &&
    visiblePanel(layout, dock, panelsIn(layout, dock, available)) === panel;
  const dismiss = useStore((s) => s.dismissSidebar);
  const show = useStore((s) => s.showPanel);
  const close = useStore((s) => s.closePanel);
  const { icon, name } = PANELS[panel];
  const toggle = useCallback(() => {
    if (!active) show(panel);
    else if (overlay) dismiss();
    else close(panel);
  }, [active, panel, close, dismiss, overlay, show]);
  const destination = overlay ? "right sidebar" : `${dock} split`;
  return (
    <IconButton
      icon={icon}
      active={active}
      controls={overlay && rightOpen ? "thread-sidebar" : undefined}
      label={active ? `Close ${name}` : `Open ${name} in the ${destination}`}
      onClick={toggle}
    />
  );
}

function ThreadHeader({ thread, compact }: { thread: ProjectThread; compact: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const project = useStore((s) => s.projects.find((p) => p.id === thread.projectId));
  const selectProject = useStore((s) => s.selectProject);
  const openThread = useStore((s) => s.openThread);
  const parentId = useStore(
    (s) =>
      s.threads.find(
        (candidate) => candidate.id === (thread.parentThreadId ?? thread.assignment?.coordinatorId),
      )?.id,
  );
  const openParent = useCallback(() => {
    if (parentId) openThread(parentId);
  }, [parentId, openThread]);
  const openProject = useCallback(
    () => selectProject(thread.projectId),
    [thread.projectId, selectProject],
  );
  const showPanel = useStore((s) => s.showPanel);
  const startRename = useCallback(() => setRenaming(true), []);
  const finishRename = useCallback(() => setRenaming(false), []);
  const status = threadStatusView(thread);
  const panels = availablePanels(thread);

  return (
    <PaneBar>
      <PaneTitle>
        {parentId && (
          <IconButton icon={ArrowLeft} label="Back to the parent thread" onClick={openParent} />
        )}
        {project && (
          <>
            <button
              type="button"
              className="flex min-w-0 max-w-1/3 shrink-0 items-center gap-2 rounded text-fg-muted hover:text-fg"
              title={`Open ${project.name}`}
              onClick={openProject}
            >
              <ProjectMark project={project} />
              <span className="truncate">{project.name}</span>
            </button>
            <span aria-hidden="true" className="mx-1 text-fg-faint">
              /
            </span>
          </>
        )}
        {renaming ? (
          <ThreadTitleEditor thread={thread} done={finishRename} />
        ) : (
          <PaneHeading title={thread.title}>{thread.title}</PaneHeading>
        )}
        {status.dot !== "status-dot-idle" && (
          <span className="flex shrink-0 items-center gap-1" title={status.label}>
            <span className={status.dot} />
            <span className={clsx("text-xs", status.text)}>{status.label}</span>
          </span>
        )}
        {thread.planMode && (
          <span
            className="tag shrink-0 bg-attention-soft text-attention"
            title="The agent is read-only"
          >
            <ClipboardList size={12} />
            Plan
          </span>
        )}
      </PaneTitle>
      <div className="flex shrink-0 items-center gap-1">
        <MetadataToggle key={`${thread.id}-${compact}`} thread={thread} compact={compact} />
        {panels
          .filter((panel) => panel !== "tasks")
          .map((panel) => (
            <PanelToggle key={panel} panel={panel} available={panels} />
          ))}
        <ActionMenu label="Thread actions">
          {(close) => (
            <>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  close();
                  showPanel("tasks");
                }}
              >
                <ListChecks size={16} /> Show tasks
              </button>
              <MenuDivider />
              <ThreadCommands thread={thread} rename={startRename} close={close} />
            </>
          )}
        </ActionMenu>
      </div>
    </PaneBar>
  );
}

function createHosts(): Record<ThreadPanel, HTMLElement> {
  const hosts = {} as Record<ThreadPanel, HTMLElement>;
  for (const panel of PANEL_ORDER) {
    hosts[panel] = document.createElement("div");
    hosts[panel].className = "h-full";
  }
  return hosts;
}

const percent = (share: number) => `${(share * 100).toFixed(2)}%`;

/**
 * The open thread, filling the content pane. The chat is the main pane; the other panels
 * dock in a split to its right (vsplit) or below it (hsplit).
 */
export function ThreadView() {
  const thread = useStore(selectActiveThread);
  const layout = useStore((s) => s.threadLayout);
  const pinned = useStore((s) => isPinned(s.sidebarLayout, "right"));
  const overlayOpen = useStore((s) => s.sidebarOverlay === "right");
  const dismiss = useStore((s) => s.dismissSidebar);
  const available = thread ? availablePanels(thread) : [];
  const right = panelsIn(layout, "right", available);
  const bottom = panelsIn(layout, "bottom", available);
  const rightVisible = right.length > 0 && (pinned || overlayOpen);
  const sidebar = useRef<HTMLDivElement>(null);
  useSidebarOverlay(sidebar, "right", overlayOpen && rightVisible);
  useLayoutEffect(() => {
    if (overlayOpen && !right.length) dismiss();
  }, [overlayOpen, right.length, dismiss]);

  // A remembered tab must not launch a terminal or fetch transcripts behind a
  // closed sidebar in a new thread. Once shown, keep its hosts across dismissals.
  const [rightSeen, setRightSeen] = useState(rightVisible);
  if (rightVisible && !rightSeen) setRightSeen(true);
  const mounted = (panel: ThreadPanel) =>
    bottom.includes(panel) || (rightSeen && right.includes(panel));
  const showRuns = mounted("subagents") || mounted("artifacts");
  const runs = useSubagents(showRuns && thread && !thread.initiative ? thread : undefined);
  // Reserve 288px for the metadata panel and its gutter. Give a narrow chat its full width
  // and let the info button open the same controls as a popover instead.
  const [compact, setCompact] = useState(true);
  const measureChat = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 824));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const reserveAside = layout.metadata && !compact;
  const resizeDock = useStore((s) => s.resizeDock);
  const taskCount = useStore((s) => (thread ? (s.tasksByThread[thread.id]?.length ?? 0) : 0));
  // Panels render into long-lived elements that the docks adopt, so moving a panel between
  // splits moves its DOM instead of remounting it (which would kill the shell's PTY).
  const [hosts] = useState(createHosts);
  // The shell holds a live PTY: once opened, keep it while the thread stays open.
  const [shellSeen, setShellSeen] = useState(false);
  const shellVisible =
    visiblePanel(layout, "bottom", bottom) === "shell" ||
    (rightVisible && visiblePanel(layout, "right", right) === "shell");
  if (shellVisible && !shellSeen) setShellSeen(true);
  const resizeRight = useCallback((share: number) => resizeDock("right", share), [resizeDock]);
  const resizeBottom = useCallback((share: number) => resizeDock("bottom", share), [resizeDock]);

  const rightStyle = useMemo<CSSProperties>(
    () => ({
      width: pinned
        ? `clamp(16rem, ${percent(layout.size.right)}, calc(100% - 22rem))`
        : `min(calc(100% - 4rem), max(20rem, ${percent(layout.size.right)}))`,
    }),
    [layout.size.right, pinned],
  );
  const bottomStyle = useMemo<CSSProperties>(
    () => ({ height: `clamp(8rem, ${percent(layout.size.bottom)}, calc(100% - 16rem))` }),
    [layout.size.bottom],
  );

  if (!thread) {
    return null;
  }

  const coordinatorId = thread.initiative
    ? thread.id
    : (thread.assignment?.coordinatorId ?? thread.verification?.coordinatorId);

  return (
    <div className="flex flex-col h-full min-w-0 bg-canvas">
      <ThreadHeader key={thread.id} thread={thread} compact={compact} />
      <div data-split-container="" className="relative flex flex-1 min-h-0 overflow-clip">
        <div data-split-container="" className="flex flex-col flex-1 min-w-0">
          <div className="flex flex-1 min-h-0">
            <div className="flex flex-1 min-w-0 min-h-0 flex-col">
              {coordinatorId && (
                <InitiativeHandoffs
                  key={thread.id}
                  coordinatorId={coordinatorId}
                  recipientId={thread.id}
                />
              )}
              <div ref={measureChat} className="relative flex-1 min-w-0 min-h-0">
                <ThreadChat key={thread.id} threadId={thread.id} reserveAside={reserveAside} />
                {reserveAside && <ThreadMetadata key={thread.id} thread={thread} />}
              </div>
            </div>
          </div>
          {bottom.length > 0 && (
            <>
              <SplitHandle axis="y" onResize={resizeBottom} />
              <div className="flex-shrink-0 min-h-0" style={bottomStyle}>
                <ThreadDock dock="bottom" panels={bottom} hosts={hosts} taskCount={taskCount} />
              </div>
            </>
          )}
        </div>
        {rightSeen && right.length > 0 && (
          <div
            ref={sidebar}
            id="thread-sidebar"
            inert={!rightVisible}
            data-overlay={!pinned || undefined}
            className={clsx(
              "flex shrink-0 min-w-0",
              !pinned && "absolute inset-y-0 right-0 z-20",
              overlayOpen && "shadow-overlay motion-safe:animate-slide-in-right",
              !rightVisible && "invisible pointer-events-none",
            )}
            style={rightStyle}
          >
            <SplitHandle axis="x" onResize={resizeRight} />
            <ThreadDock dock="right" panels={right} hosts={hosts} taskCount={taskCount} />
          </div>
        )}
      </div>
      {mounted("initiative") &&
        createPortal(<InitiativeOverview key={thread.id} coordinator={thread} />, hosts.initiative)}
      {mounted("subagents") &&
        createPortal(
          <SubagentPanel key={thread.id} thread={thread} runs={runs} />,
          hosts.subagents,
        )}
      {mounted("artifacts") &&
        createPortal(
          <ThreadArtifacts key={thread.id} thread={thread} runs={runs} />,
          hosts.artifacts,
        )}
      {mounted("tasks") &&
        createPortal(<ThreadTasks key={thread.id} thread={thread} />, hosts.tasks)}
      {mounted("diff") &&
        createPortal(<ThreadDiffTab key={thread.id} threadId={thread.id} />, hosts.diff)}
      {shellSeen && createPortal(<ThreadShell key={thread.id} threadId={thread.id} />, hosts.shell)}
    </div>
  );
}
