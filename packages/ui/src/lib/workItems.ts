import { milestonesOf } from "./milestones";
import type { InitiativeDecision, Task, Thread } from "../types";
import { assignmentStatusView } from "./threadStatus";

/** The row's leading mark: a status dot, or a check for a finished turn. */
export type WorkMark = "running" | "waiting" | "error" | "done" | "update";

export interface WorkItem {
  thread: Thread;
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
  /** Idle threads, newest first: what agents finished. Unread ones are always listed. */
  updates: WorkItem[];
}

interface AttentionItem extends WorkItem {
  priority: number;
}

const UPDATES_LIMIT = 8;

const ASSIGNMENT_MARK: Record<string, WorkMark> = {
  blocked: "waiting",
  failed: "error",
  ready: "done",
};

function attentionItem(thread: Thread, coordinatorIds: Set<string>): AttentionItem | null {
  const assignment = thread.assignment;
  if (assignment && coordinatorIds.has(assignment.coordinatorId)) {
    const status = assignmentStatusView(thread);
    if (status.state !== "failed" && status.state !== "blocked" && status.state !== "ready") {
      return null;
    }
    return {
      assignmentId: thread.id,
      color: status.color,
      coordinatorId: assignment.coordinatorId,
      detail: status.state === "failed" ? assignment.brief : assignment.report?.summary,
      label: status.label,
      mark: ASSIGNMENT_MARK[status.state] ?? "waiting",
      priority: status.priority + 1,
      thread,
    };
  }
  const coordinatorId = thread.initiative ? thread.id : undefined;
  if (thread.initiative?.decision) {
    return {
      color: "text-attention",
      coordinatorId,
      decision: thread.initiative.decision,
      detail: thread.initiative.decision.question,
      label: "Decision needed",
      mark: "waiting",
      priority: 0,
      thread,
    };
  }
  return thread.status === "error"
    ? { color: "text-danger", coordinatorId, label: "Failed", mark: "error", priority: 1, thread }
    : null;
}

function openUserTasks(threads: Thread[], tasksByThread: Record<string, Task[]>): Task[] {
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
  threads: Thread[],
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
  const initiativeItem = (thread: Thread) => {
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
    const attention = attentionItem(thread, coordinatorIds);
    if (attention) {
      needsYou.push(
        thread.initiative ? { ...attention, progress: initiativeItem(thread).progress } : attention,
      );
      continue;
    }
    if (coordinatorIds.has(thread.assignment?.coordinatorId ?? "")) {
      continue;
    }
    const base = { thread, ...(thread.initiative ? initiativeItem(thread) : {}) };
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
    updates: updates.filter((item, index) => item.unread || index < UPDATES_LIMIT),
    userTasks: openUserTasks(threads, tasksByThread),
    working,
  };
}
