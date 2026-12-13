import type { Task } from "../types";

/** An initiative's milestones: the coordinator's own tasks, not the ones it handed the user. */
export function milestonesOf(tasks: Task[]): Task[] {
  return tasks.filter((task) => task.assignee === "agent");
}
