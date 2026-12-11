import type { Thread } from "./types.ts";

/** Shared by the Dock badge and the renderer’s thread counts. */
export function threadNeedsAttention(thread: Thread): boolean {
  return (
    thread.archivedAt === null &&
    (thread.unread || thread.status === "error" || !!thread.initiative?.decision)
  );
}

export function countNeedsAttention(threads: Thread[]): number {
  return threads.filter(threadNeedsAttention).length;
}
