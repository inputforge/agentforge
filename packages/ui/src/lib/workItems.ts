import { threadIsResting } from "@agentforge/common/attention";
import { milestonesOf } from "./milestones";
import type { InitiativeDecision, ProjectThread, Task } from "../types";
import { assignmentStatusView } from "./threadStatus";

/** The row's leading mark: a status dot, or a check for a finished turn. */
export type WorkMark = "running" | "waiting" | "error" | "done" | "update";

export interface WorkItem {
  thread: ProjectThread;
  mark: WorkMark;
  /** The state in words; finished turns go without. */
  label?: string;
  color: string;
  detail?: string;
  progress?: string;
  coordinatorId?: string;
  assignmentId?: string;
  /** A question the coordinator is waiting on; the row expands to answer it. */
  decision?: InitiativeDecision;
  /** A finished turn the user has not read. */
  unread?: boolean;
}

export interface WorkQueueItems {
  needsYou: WorkItem[];
  /** Open to-dos agents handed the user, newest first. */
  userTasks: Task[];
  working: WorkItem[];
  /** Idle threads, newest first: what agents finished. Unread and failed ones are always listed. */
  updates: WorkItem[];
}

interface AttentionItem extends WorkItem {
  priority: number;
}

const UPDATES_LIMIT = 8;

/**
 * What an agent asked of the user through a tool: a worker's blocked report or a coordinator's
 * decision. A turn that merely ended, however it reads, is an update, not a request.
 */
function attentionItem(thread: ProjectThread, coordinatorIds: Set<string>): AttentionItem | null {
  const assignment = thread.assignment;
  if (assignment && coordinatorIds.has(assignment.coordinatorId)) {
    const status = assignmentStatusView(thread);
    return status.state === "blocked"
      ? {
          assignmentId: thread.id,
          color: status.color,
          coordinatorId: assignment.coordinatorId,
          detail: assignment.report?.summary,
          label: status.label,
          mark: "waiting",
          priority: 1,
          thread,
        }
      : null;
  }
  const decision = thread.initiative?.decision;
  return decision
    ? {
        color: "text-attention",
        coordinatorId: thread.id,
        decision,
        detail: decision.question,
        label: "Decision needed",
        mark: "waiting",
        priority: 0,
        thread,
      }
    : null;
}

function openUserTasks(threads: ProjectThread[], tasksByThread: Record<string, Task[]>): Task[] {
  return threads
    .flatMap((thread) => tasksByThread[thread.id] ?? [])
    .filter((task) => task.assignee === "user" && task.status !== "done")
    .toSorted((a, b) => b.createdAt - a.createdAt);
}

/**
 * Sorts threads into the one list each belongs to. Workers of a listed initiative appear only
 * when they need you; otherwise the initiative's row stands for them.
 */
export function workQueueItems(
  threads: ProjectThread[],
  tasksByThread: Record<string, Task[]>,
): WorkQueueItems {
  const coordinatorIds = new Set(
    threads.filter((thread) => thread.initiative).map((thread) => thread.id),
  );
  const coordinatorsWithRunningWorkers = new Set(
    threads
      .filter((thread) => thread.status === "running")
      .map((thread) => thread.assignment?.coordinatorId),
  );
  const initiativeItem = (thread: ProjectThread) => {
    const milestones = milestonesOf(tasksByThread[thread.id] ?? []);
    const done = milestones.filter((task) => task.status === "done").length;
    const next =
      milestones.find((task) => task.status === "in_progress") ??
      milestones.find((task) => task.status === "todo");
    const goal = thread.initiative?.goal;
    return {
      coordinatorId: thread.id,
      detail: next?.title ?? (goal === thread.title ? undefined : goal),
      progress: milestones.length ? `${done}/${milestones.length} milestones` : undefined,
    };
  };

  const needsYou: AttentionItem[] = [];
  const working: WorkItem[] = [];
  const updates: WorkItem[] = [];
  for (const thread of threads) {
    if (threadIsResting(thread)) continue;
    const attention = attentionItem(thread, coordinatorIds);
    if (attention) {
      needsYou.push(
        thread.initiative ? { ...attention, progress: initiativeItem(thread).progress } : attention,
      );
      continue;
    }
    const base = { thread, ...(thread.initiative ? initiativeItem(thread) : {}) };
    if (thread.status === "error") {
      // A failure is how a turn ended, not something an agent asked of you.
      updates.push({
        ...base,
        color: "text-danger",
        label: "Failed",
        mark: "error",
        unread: thread.unread,
      });
      continue;
    }
    if (coordinatorIds.has(thread.assignment?.coordinatorId ?? "")) {
      continue;
    }
    if (thread.status === "running" || coordinatorsWithRunningWorkers.has(thread.id)) {
      working.push({ ...base, color: "text-running", label: "Working", mark: "running" });
    } else {
      updates.push({ ...base, color: "text-fg-faint", mark: "update", unread: thread.unread });
    }
  }
  // oxlint-disable unicorn/no-array-sort -- The renderer targets ES2022 and these arrays are local.
  needsYou.sort((a, b) => a.priority - b.priority || b.thread.updatedAt - a.thread.updatedAt);
  updates.sort((a, b) => b.thread.updatedAt - a.thread.updatedAt);
  // oxlint-enable unicorn/no-array-sort
  return {
    needsYou,
    updates: updates.filter(
      (item, index) => item.unread || item.mark === "error" || index < UPDATES_LIMIT,
    ),
    userTasks: openUserTasks(threads, tasksByThread),
    working,
  };
}
