import { useMemo } from "react";

import { milestonesOf } from "../lib/milestones";
import { useStore } from "../store";
import type { Task } from "../types";

const NO_TASKS: Task[] = [];

export function useMilestones(coordinatorId: string): Task[] {
  const tasks = useStore((s) => s.tasksByThread[coordinatorId] ?? NO_TASKS);
  return useMemo(() => milestonesOf(tasks), [tasks]);
}
