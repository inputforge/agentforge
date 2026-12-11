import { useMemo } from "react";

import { useStore } from "../store";
import type { Task, Thread } from "../types";

/** Live threads in the sidebar's scope: one project, or every project in the "All" view. */
export function useVisibleThreads(): Thread[] {
  const threads = useStore((s) => s.threads);
  const selectedProjectId = useStore((s) => s.selectedProjectId);
  return useMemo(
    () =>
      selectedProjectId === null
        ? threads
        : threads.filter((t) => t.projectId === selectedProjectId),
    [threads, selectedProjectId],
  );
}

/** Tasks of the visible threads, in each thread's own order. */
export function useVisibleTasks(): Task[] {
  const threads = useVisibleThreads();
  const tasksByThread = useStore((s) => s.tasksByThread);
  return useMemo(
    () => threads.flatMap((thread) => tasksByThread[thread.id] ?? []),
    [threads, tasksByThread],
  );
}
