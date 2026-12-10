import type { InitiativeDecision, Task, Thread } from "../types";
import { relativeTime } from "./relativeTime";
import { assignmentStatusView } from "./threadStatus";

export interface WorkItem {
  thread: Thread;
  label: string;
  color: string;
  detail?: string;
  progress?: string;
  coordinatorId?: string;
  assignmentId?: string;
  /** A question the coordinator is waiting on; the row expands to answer it. */
  decision?: InitiativeDecision;
}

export interface WorkQueueItems {
  needsYou: WorkItem[];
  working: WorkItem[];
  /** Idle threads to pick back up, newest first. */
  recent: WorkItem[];
}

interface AttentionItem extends WorkItem {
  priority: number;
}

const RECENT_LIMIT = 6;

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
      priority: 0,
      thread,
    };
  }
  if (thread.status === "error") {
    return { color: "text-danger", coordinatorId, label: "Failed", priority: 1, thread };
  }
  return thread.unread
    ? { color: "text-attention", coordinatorId, label: "New reply", priority: 4, thread }
    : null;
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
    const milestones = tasksByThread[thread.id] ?? [];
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
  const recent: WorkItem[] = [];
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
      working.push({ ...base, color: "text-running", label: "Working" });
    } else {
      recent.push({ ...base, color: "text-fg-faint", label: relativeTime(thread.updatedAt) });
    }
  }
  // oxlint-disable unicorn/no-array-sort -- The renderer targets ES2022 and these arrays are local.
  needsYou.sort((a, b) => a.priority - b.priority || b.thread.updatedAt - a.thread.updatedAt);
  recent.sort((a, b) => b.thread.updatedAt - a.thread.updatedAt);
  // oxlint-enable unicorn/no-array-sort
  return { needsYou, recent: recent.slice(0, RECENT_LIMIT), working };
}
