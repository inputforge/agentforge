import { clsx } from "clsx";
import { ArrowUpRight, Check, ChevronRight, Circle, CircleCheck } from "lucide-react";
import { useCallback, useState } from "react";
import type { ReactNode } from "react";

import { RelativeTime } from "../ui/RelativeTime";
import type { WorkItem, WorkMark, WorkQueueItems } from "../../lib/workItems";
import { useStore } from "../../store";
import type { Task } from "../../types";
import { IconButton } from "../layout/IconButton";
import { DecisionCard } from "../thread/DecisionCard";
import { AssignmentReview } from "./AssignmentReview";
import { AgentMeta, ProjectMeta, WorkMeta } from "./WorkMeta";

/** How many items needing you are listed before "Show all". */
const NEEDS_YOU_FOLDED = 3;

const DOT: Record<Exclude<WorkMark, "update">, string> = {
  done: "status-dot-done",
  error: "status-dot-error",
  running: "status-dot-running",
  waiting: "status-dot-waiting",
};

function LeadingMark({ mark, unread }: { mark: WorkMark; unread?: boolean }) {
  return (
    <span className="flex h-5 w-4 shrink-0 items-center justify-center">
      {mark === "update" ? (
        <Check size={16} className={unread ? "text-success" : "text-fg-faint"} />
      ) : (
        <span className={DOT[mark]} />
      )}
    </span>
  );
}

function Trailing({ updatedAt, rotate }: { updatedAt: number; rotate?: boolean }) {
  return (
    <span className="flex h-5 shrink-0 items-center gap-2 text-xs text-fg-faint">
      <RelativeTime at={updatedAt} />
      <ChevronRight
        size={16}
        className={clsx("transition-transform group-hover:text-accent", rotate && "rotate-90")}
      />
    </span>
  );
}

function WorkItemRow({
  item,
  showProject,
  onSelectCoordinator,
  selected,
  showInitiativeDetails,
  defaultExpanded,
  shortcuts,
}: {
  item: WorkItem;
  showProject: boolean;
  onSelectCoordinator: (coordinatorId: string, assignmentId?: string) => void;
  selected: boolean;
  showInitiativeDetails: boolean;
  defaultExpanded: boolean;
  shortcuts: boolean;
}) {
  const openThread = useStore((s) => s.openThread);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const { decision, thread } = item;
  // Decisions and worker reports open in place: the row is where they are dealt with.
  const expands = !!decision || !!item.assignmentId;
  const open = useCallback(() => {
    if (expands) {
      setExpanded((value) => !value);
    } else if (item.coordinatorId) {
      onSelectCoordinator(item.coordinatorId, item.assignmentId);
    } else {
      openThread(thread.id);
    }
  }, [expands, item.assignmentId, item.coordinatorId, thread.id, onSelectCoordinator, openThread]);
  const openInitiative = useCallback(
    () => openThread(thread.id, "initiative"),
    [thread.id, openThread],
  );
  const discuss = useCallback(() => {
    if (item.coordinatorId) {
      onSelectCoordinator(item.coordinatorId, item.assignmentId);
    }
  }, [item.assignmentId, item.coordinatorId, onSelectCoordinator]);

  return (
    <li className={clsx("transition-colors", selected ? "bg-selected" : "hover:bg-hover")}>
      <div className="flex">
        <button
          type="button"
          aria-pressed={item.coordinatorId && !expands ? selected : undefined}
          aria-expanded={expands ? expanded : undefined}
          className="group flex min-w-0 flex-1 items-start gap-3 px-4 py-2 text-left"
          onClick={open}
        >
          <LeadingMark mark={item.mark} unread={item.unread} />
          <div className="min-w-0 flex-1">
            <p
              className={clsx(
                "wrap-break-word text-sm",
                item.unread || item.mark !== "update" ? "text-fg-strong" : "text-fg",
                item.unread && "font-medium",
              )}
            >
              {thread.title}
            </p>
            <WorkMeta>
              {item.label && <span className={item.color}>{item.label}</span>}
              {showProject && <ProjectMeta projectId={thread.projectId} />}
              <AgentMeta thread={thread} />
              {item.progress}
            </WorkMeta>
            {item.detail && !(expands && expanded) && (
              <p className="mt-1 line-clamp-2 wrap-break-word text-sm text-fg-muted">
                {item.detail}
              </p>
            )}
          </div>
          <Trailing updatedAt={thread.updatedAt} rotate={expands && expanded} />
        </button>
        {showInitiativeDetails && (
          <div className="flex shrink-0 items-start pr-4 pt-1">
            <IconButton
              icon={ArrowUpRight}
              label="Open initiative details"
              onClick={openInitiative}
            />
          </div>
        )}
      </div>
      {expanded && (decision || item.assignmentId) && (
        <div className="pb-3 pl-11 pr-4">
          {decision ? (
            <DecisionCard
              key={decision.id}
              decision={decision}
              threadId={thread.id}
              inline
              shortcuts={shortcuts}
            />
          ) : (
            <AssignmentReview worker={thread} onDiscuss={discuss} />
          )}
        </div>
      )}
    </li>
  );
}

/** A to-do an agent handed the user. Checking it off tells the agent. */
function UserTaskRow({ task, showProject }: { task: Task; showProject: boolean }) {
  const thread = useStore((s) => s.threads.find((t) => t.id === task.threadId));
  const openThread = useStore((s) => s.openThread);
  const moveTask = useStore((s) => s.moveTask);
  const complete = useCallback(() => void moveTask(task.id, "done"), [moveTask, task.id]);
  const open = useCallback(() => openThread(task.threadId), [openThread, task.threadId]);

  return (
    <li className="flex items-start gap-3 px-4 py-2 transition-colors hover:bg-hover">
      <button
        type="button"
        className="group/check flex h-5 w-4 shrink-0 items-center justify-center text-fg-faint hover:text-success"
        aria-label={`Mark “${task.title}” done`}
        title="Mark done and tell the agent"
        onClick={complete}
      >
        <Circle size={16} className="group-hover/check:hidden" />
        <CircleCheck size={16} className="hidden group-hover/check:block" />
      </button>
      <button
        type="button"
        className="group flex min-w-0 flex-1 items-start gap-3 text-left"
        onClick={open}
      >
        <div className="min-w-0 flex-1">
          <p className="wrap-break-word text-sm text-fg-strong">{task.title}</p>
          {task.notes && (
            <p className="mt-1 line-clamp-2 whitespace-pre-wrap wrap-break-word text-sm text-fg-muted">
              {task.notes}
            </p>
          )}
          <WorkMeta>
            {showProject && <ProjectMeta projectId={task.projectId} />}
            {thread && <AgentMeta thread={thread} prefix="from" />}
            {thread && <span className="truncate">{thread.title}</span>}
          </WorkMeta>
        </div>
        <Trailing updatedAt={task.createdAt} />
      </button>
    </li>
  );
}

function WorkSection({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section>
      <h2 className="section-label flex h-8 items-center px-4">{title}</h2>
      <ul className="divide-y divide-line/60">{children}</ul>
      {footer}
    </section>
  );
}

/**
 * The fleet, in the order it needs you: what is waiting on you, the to-dos agents handed you,
 * what is in progress, and what agents finished. Empty sections are left out.
 */
export function WorkQueue({
  items,
  showProject = false,
  coordinatorId,
  assignmentId,
  onSelectCoordinator,
}: {
  items: WorkQueueItems;
  showProject?: boolean;
  coordinatorId?: string;
  assignmentId?: string;
  onSelectCoordinator: (coordinatorId: string, assignmentId?: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const toggleAll = useCallback(() => setShowAll((value) => !value), []);
  const needsYou = showAll ? items.needsYou : items.needsYou.slice(0, NEEDS_YOU_FOLDED);
  const firstDecision = items.needsYou.find((item) => item.decision);

  const row = (item: WorkItem, inProgress: boolean) => (
    <WorkItemRow
      key={item.thread.id}
      item={item}
      showProject={showProject}
      onSelectCoordinator={onSelectCoordinator}
      showInitiativeDetails={inProgress && item.thread.initiative !== null}
      defaultExpanded={item === firstDecision}
      shortcuts={item === firstDecision}
      selected={
        !!coordinatorId &&
        item.coordinatorId === coordinatorId &&
        item.assignmentId === assignmentId
      }
    />
  );

  return (
    <div className="space-y-4">
      {needsYou.length > 0 && (
        <WorkSection
          title="Waiting on you"
          footer={
            items.needsYou.length > NEEDS_YOU_FOLDED && (
              <button type="button" className="btn-ghost mx-2 mt-1" onClick={toggleAll}>
                {showAll ? "Show fewer" : `Show all ${items.needsYou.length}`}
                <ChevronRight size={16} className={clsx(showAll ? "-rotate-90" : "rotate-90")} />
              </button>
            )
          }
        >
          {needsYou.map((item) => row(item, false))}
        </WorkSection>
      )}
      {items.userTasks.length > 0 && (
        <WorkSection title="Your tasks">
          {items.userTasks.map((task) => (
            <UserTaskRow key={task.id} task={task} showProject={showProject} />
          ))}
        </WorkSection>
      )}
      {items.working.length > 0 && (
        <WorkSection title="In progress">
          {items.working.map((item) => row(item, true))}
        </WorkSection>
      )}
      {items.updates.length > 0 && (
        <WorkSection title="Updates">{items.updates.map((item) => row(item, true))}</WorkSection>
      )}
    </div>
  );
}
