import { useMemo } from "react";

import { workQueueItems } from "../lib/workItems";
import type { WorkQueueItems } from "../lib/workItems";
import { useStore } from "../store";
import type { Thread } from "../types";

/** The work queue over the given threads: one project's, or every project's. */
export function useWorkQueue(threads: Thread[]): WorkQueueItems {
  const tasksByThread = useStore((s) => s.tasksByThread);
  return useMemo(() => workQueueItems(threads, tasksByThread), [tasksByThread, threads]);
}
