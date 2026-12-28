import type { Thread } from "./types.ts";

/** Settled or snoozed: out of the way until something happens on it. */
export function threadIsResting(thread: Thread): boolean {
  return thread.settledAt !== undefined || thread.snoozedUntil !== undefined;
}

/** Shared by the Dock badge and the renderer’s thread counts. */
export function threadNeedsAttention(thread: Thread): boolean {
  return (
    thread.archivedAt === null &&
    !threadIsResting(thread) &&
    (thread.unread || thread.status === "error" || !!thread.initiative?.decision)
  );
}

export function countNeedsAttention(threads: Thread[]): number {
  return threads.filter(threadNeedsAttention).length;
}
