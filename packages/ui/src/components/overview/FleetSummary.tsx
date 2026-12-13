import { useMemo } from "react";

import type { WorkQueueItems } from "../../lib/workItems";
import { useStore } from "../../store";
import type { Thread } from "../../types";

function startOfToday(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/** The fleet at a glance: how much is waiting on you, then counts of what agents are doing. */
export function FleetSummary({ threads, items }: { threads: Thread[]; items: WorkQueueItems }) {
  const tasksByThread = useStore((s) => s.tasksByThread);
  const doneToday = useMemo(() => {
    const since = startOfToday();
    return threads
      .flatMap((thread) => tasksByThread[thread.id] ?? [])
      .filter((task) => task.status === "done" && task.updatedAt >= since).length;
  }, [tasksByThread, threads]);
  const running = threads.filter((thread) => thread.status === "running").length;
  const failed = threads.filter((thread) => thread.status === "error").length;
  const waiting = items.needsYou.length + items.userTasks.length;

  return (
    <header className="px-4 pb-4 pt-8">
      <h1 className="text-xl font-semibold text-fg-strong">
        {waiting ? `${waiting} waiting on you` : "Nothing needs you"}
      </h1>
      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
        {running > 0 && (
          <span className="tag bg-running-soft text-running">
            <span className="status-dot-running" />
            {running} running
          </span>
        )}
        {failed > 0 && (
          <span className="tag bg-danger-soft text-danger">
            <span className="status-dot-error" />
            {failed} failed
          </span>
        )}
        {items.userTasks.length > 0 && (
          <span className="tag bg-hover text-fg-muted">
            {items.userTasks.length} {items.userTasks.length === 1 ? "task" : "tasks"}
          </span>
        )}
        {doneToday > 0 && (
          <span className="tag bg-hover text-fg-muted">{doneToday} done today</span>
        )}
      </div>
    </header>
  );
}
