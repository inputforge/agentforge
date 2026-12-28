import type { Thread } from "../types";

export function moveBlocker(thread: Thread): string | undefined {
  if (thread.status === "running") return "Available when the agent finishes";
  if (thread.initiative || thread.assignment || thread.verification) {
    return "A thread in an initiative stays in its project";
  }
  return undefined;
}

export function restBlocker(thread: Thread): string | undefined {
  if (thread.status === "running") return "Available when the agent finishes";
  if (thread.initiative?.decision) return "Answer the open decision first";
  return undefined;
}
