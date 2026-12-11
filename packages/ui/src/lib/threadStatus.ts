import type { Thread } from "../types";

/** One visual vocabulary for a thread's state, shared by the sidebar, cards and drawer. */
export function threadStatusView(thread: Thread): { dot: string; label: string; text: string } {
  if (thread.status === "error") {
    return { dot: "status-dot-error", label: "Error", text: "text-danger" };
  }
  if (thread.initiative?.decision) {
    return { dot: "status-dot-waiting", label: "Decision", text: "text-attention" };
  }
  if (thread.status === "running") {
    return { dot: "status-dot-running", label: "Running", text: "text-running" };
  }
  if (thread.unread) {
    return { dot: "status-dot-waiting", label: "Waiting", text: "text-attention" };
  }
  return { dot: "status-dot-idle", label: "Idle", text: "text-fg-faint" };
}

export function assignmentStatusView(worker: Thread) {
  if (worker.archivedAt !== null) {
    return { state: "archived", label: "Archived", color: "text-fg-faint", priority: 5 };
  }
  if (worker.status === "error") {
    return { state: "failed", label: "Failed", color: "text-danger", priority: 0 };
  }
  if (worker.assignment?.report?.status === "blocked") {
    return { state: "blocked", label: "Blocked", color: "text-attention", priority: 1 };
  }
  if (worker.status === "running") {
    return { state: "running", label: "In progress", color: "text-running", priority: 3 };
  }
  if (worker.assignment?.report?.status === "ready") {
    return { state: "ready", label: "Ready for review", color: "text-success", priority: 2 };
  }
  return {
    state: "waiting",
    label: worker.sessionId ? "Awaiting report" : "Starting",
    color: "text-fg-faint",
    priority: 4,
  };
}
