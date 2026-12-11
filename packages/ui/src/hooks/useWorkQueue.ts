import { useMemo } from "react";

import { workQueueItems } from "../lib/workItems";
import type { WorkQueueItems } from "../lib/workItems";
import { useStore } from "../store";
import type { Thread } from "../types";

/** The work queue for one project, or for every project. */
export function useWorkQueue(threads: Thread[], projectId?: string): WorkQueueItems {
  const tasksByThread = useStore((s) => s.tasksByThread);
  return useMemo(() => {
    const items = workQueueItems(threads, tasksByThread);
    // The sidebar already lists the selected project's threads; an initiative's row also
    // carries its progress.
    return projectId
      ? { ...items, recent: items.recent.filter((item) => item.thread.initiative) }
      : items;
  }, [projectId, tasksByThread, threads]);
}
