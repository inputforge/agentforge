import { clsx } from "clsx";
import { Archive, ArrowLeft, ClipboardList } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";

import { PANELS } from "../../lib/threadPanels";
import { threadStatusView } from "../../lib/threadStatus";
import { PANEL_ORDER, panelsIn, selectActiveThread, useStore } from "../../store";
import type { ThreadPanel } from "../../store";
import type { ProjectThread } from "../../types";
import { PaneActions, PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { IconButton } from "../layout/IconButton";
import { SplitHandle } from "../layout/SplitHandle";
import { InitiativeHandoffs } from "../overview/InitiativeHandoffs";
import { InitiativeOverview } from "./InitiativeOverview";
import { ThreadChat } from "./ThreadChat";
import { ThreadDiffTab } from "./ThreadDiffTab";
import { ThreadShell } from "./ThreadShell";
import { ThreadDock } from "./ThreadDock";
import { MetadataToggle, ThreadMetadata } from "./ThreadMetadata";
import { ThreadTasks } from "./ThreadTasks";

const WORKER_PANELS: readonly ThreadPanel[] = ["tasks", "diff", "shell"];
const COORDINATOR_PANELS: readonly ThreadPanel[] = ["initiative", "tasks"];
const WORKTREE_COORDINATOR_PANELS: readonly ThreadPanel[] = ["initiative", ...WORKER_PANELS];

function availablePanels(thread: ProjectThread): readonly ThreadPanel[] {
  if (!thread.initiative) {
    return WORKER_PANELS;
  }
  return thread.mode === "worktree" ? WORKTREE_COORDINATOR_PANELS : COORDINATOR_PANELS;
}

function PanelToggle({ panel }: { panel: ThreadPanel }) {
  const open = useStore((s) => s.threadLayout.open.includes(panel));
  const dock = useStore((s) => s.threadLayout.dockOf[panel]);
  const togglePanel = useStore((s) => s.togglePanel);
  const handleClick = useCallback(() => togglePanel(panel), [togglePanel, panel]);
  const { icon, name } = PANELS[panel];
  return (
    <IconButton
      icon={icon}
      active={open}
      label={open ? `Close ${name}` : `Open ${name} in the ${dock} split`}
      onClick={handleClick}
    />
  );
}

function ThreadHeader({ thread }: { thread: ProjectThread }) {
  const closeThread = useStore((s) => s.closeThread);
  const openThread = useStore((s) => s.openThread);
  const coordinatorId = useStore(
    (s) => s.threads.find((candidate) => candidate.id === thread.assignment?.coordinatorId)?.id,
  );
  const archiveThread = useStore((s) => s.archiveThread);
  const status = threadStatusView(thread);

  const handleArchive = useCallback(
    () => void archiveThread(thread.id),
    [archiveThread, thread.id],
  );
  const handleBack = useCallback(() => {
    if (coordinatorId) {
      openThread(coordinatorId);
    } else {
      closeThread();
    }
  }, [closeThread, coordinatorId, openThread]);

  return (
    <PaneBar>
      <PaneTitle>
        <IconButton
          icon={ArrowLeft}
          label={coordinatorId ? "Back to the initiative" : "Back to the overview"}
          onClick={handleBack}
        />
        <span className={status.dot} />
        <PaneHeading title={thread.title}>{thread.title}</PaneHeading>
        <span className={clsx("text-sm flex-shrink-0", status.text)}>{status.label}</span>
        {thread.planMode && (
          <span
            className="tag flex-shrink-0 bg-attention-soft text-attention"
            title="Plan mode: the agent is read-only"
          >
            <ClipboardList size={12} />
            Plan
          </span>
        )}
      </PaneTitle>
      <PaneActions>
        <MetadataToggle />
        <span className="w-px h-4 mx-1 bg-line" />
        {availablePanels(thread).map((panel) => (
          <PanelToggle key={panel} panel={panel} />
        ))}
        <span className="w-px h-4 mx-1 bg-line" />
        <IconButton
          icon={Archive}
          label="Archive: stop the agent and hide the thread"
          onClick={handleArchive}
        />
      </PaneActions>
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
  const resizeDock = useStore((s) => s.resizeDock);
  const taskCount = useStore((s) => (thread ? (s.tasksByThread[thread.id]?.length ?? 0) : 0));
  // Panels render into long-lived elements that the docks adopt, so moving a panel between
  // splits moves its DOM instead of remounting it (which would kill the shell's PTY).
  const [hosts] = useState(createHosts);
  // The shell holds a live PTY: once opened, keep it while the thread stays open.
  const [shellFor, setShellFor] = useState<string | null>(null);
  const resizeRight = useCallback((share: number) => resizeDock("right", share), [resizeDock]);
  const resizeBottom = useCallback((share: number) => resizeDock("bottom", share), [resizeDock]);

  const rightStyle = useMemo<CSSProperties>(
    () => ({ width: percent(layout.size.right) }),
    [layout.size.right],
  );
  const bottomStyle = useMemo<CSSProperties>(
    () => ({ height: percent(layout.size.bottom) }),
    [layout.size.bottom],
  );

  const shellOpen = layout.open.includes("shell");
  if (thread && availablePanels(thread).includes("shell") && shellOpen && shellFor !== thread.id) {
    setShellFor(thread.id);
  }
  if (!thread) {
    return null;
  }

  const available = availablePanels(thread);
  const right = panelsIn(layout, "right", available);
  const bottom = panelsIn(layout, "bottom", available);
  const coordinatorId = thread.initiative
    ? thread.id
    : (thread.assignment?.coordinatorId ?? thread.verification?.coordinatorId);
  const mounted = (panel: ThreadPanel) => available.includes(panel) && layout.open.includes(panel);

  return (
    <div className="flex flex-col h-full min-w-0 bg-canvas">
      <ThreadHeader thread={thread} />
      <div className="flex flex-1 min-h-0">
        <div className="flex flex-col flex-1 min-w-0">
          <div className="flex flex-1 min-h-0">
            <div className="flex flex-1 min-w-0 min-h-0 flex-col">
              {coordinatorId && (
                <InitiativeHandoffs
                  key={thread.id}
                  coordinatorId={coordinatorId}
                  recipientId={thread.id}
                />
              )}
              <div className="relative flex-1 min-w-0 min-h-0">
                <ThreadChat key={thread.id} threadId={thread.id} />
              </div>
            </div>
            {layout.metadata && (
              <aside className="w-80 flex-shrink-0 overflow-y-auto p-3">
                <ThreadMetadata thread={thread} />
              </aside>
            )}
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
        {right.length > 0 && (
          <>
            <SplitHandle axis="x" onResize={resizeRight} />
            <div className="flex-shrink-0 min-w-0" style={rightStyle}>
              <ThreadDock dock="right" panels={right} hosts={hosts} taskCount={taskCount} />
            </div>
          </>
        )}
      </div>
      {mounted("initiative") &&
        createPortal(<InitiativeOverview key={thread.id} coordinator={thread} />, hosts.initiative)}
      {mounted("tasks") &&
        createPortal(<ThreadTasks key={thread.id} thread={thread} />, hosts.tasks)}
      {mounted("diff") &&
        createPortal(<ThreadDiffTab key={thread.id} threadId={thread.id} />, hosts.diff)}
      {shellFor === thread.id &&
        createPortal(<ThreadShell key={thread.id} threadId={thread.id} />, hosts.shell)}
    </div>
  );
}
