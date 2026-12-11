import { z } from "zod";

import type { SessionEvent } from "@agentforge/common/ipc";
import type {
  HandoffRecipient,
  InitiativeActivity,
  InitiativeActivityPage,
  Thread,
} from "@agentforge/common/types";
import { initiativeActivityStmts, taskStmts, threadStmts } from "../db/index.ts";
import { broadcastNotification } from "../ipc/broadcast.ts";

const PAGE_SIZE = 10;
const activityId = z.number().int().positive();

export function initiativeIdForThread(thread: Thread): string | undefined {
  if (thread.initiative) return thread.id;
  return thread.assignment?.coordinatorId ?? thread.verification?.coordinatorId;
}

function requireInitiative(coordinatorId: string): void {
  const coordinator = typeof coordinatorId === "string" && threadStmts.get(coordinatorId);
  if (!coordinator || !coordinator.initiative) throw new Error("Initiative not found.");
}

function activityChanged(coordinatorId: string): void {
  broadcastNotification({
    coordinatorId,
    type: "initiative-activity-updated",
  } satisfies SessionEvent);
}

export function handoffFor(thread: Thread): HandoffRecipient {
  return { acknowledgedAt: null, threadId: thread.id, title: thread.title };
}

export function pendingInitiativeHandoffs(
  coordinatorId: string,
  recipientId?: string,
): InitiativeActivity[] {
  requireInitiative(coordinatorId);
  return initiativeActivityStmts.pending(coordinatorId, recipientId);
}

export function listThreadHandoffs(thread: Thread, before?: number): InitiativeActivityPage {
  const coordinatorId = initiativeIdForThread(thread);
  if (!coordinatorId) return { entries: [] };
  return activityPage(
    initiativeActivityStmts.pending(coordinatorId, thread.id, before, PAGE_SIZE + 1),
  );
}

export function acknowledgeInitiativeHandoff(id: number, recipientId?: string): void {
  const entry = initiativeActivityStmts.handoff(activityId.parse(id));
  if (
    !entry?.recipient ||
    (recipientId !== undefined && recipientId !== entry.recipient.threadId)
  ) {
    throw new Error("Handoff not found.");
  }
  if (initiativeActivityStmts.acknowledge(entry.id).changes) activityChanged(entry.coordinatorId);
}

function activityPage(entries: InitiativeActivity[]): InitiativeActivityPage {
  const hasMore = entries.length > PAGE_SIZE;
  if (hasMore) entries.pop();
  return { entries, nextBefore: hasMore ? entries.at(-1)?.id : undefined };
}

export function listInitiativeActivity(
  coordinatorId: string,
  before?: number,
): InitiativeActivityPage {
  const cursor = z.number().int().positive().optional().parse(before);
  requireInitiative(coordinatorId);
  return activityPage(initiativeActivityStmts.list(coordinatorId, PAGE_SIZE + 1, cursor));
}

export function recordInitiativeActivity(
  entry: Omit<InitiativeActivity, "id" | "createdAt">,
  update?: () => void,
): number {
  const id = initiativeActivityStmts.insert({ ...entry, createdAt: Date.now() }, update);
  activityChanged(entry.coordinatorId);
  return id;
}

export function activityThread(thread: Thread, taskId = thread.assignment?.taskId) {
  const task = taskId ? taskStmts.get(taskId) : null;
  return {
    threadId: thread.id,
    threadTitle: thread.title,
    ...(task && { taskId: task.id, taskTitle: task.title }),
  };
}
