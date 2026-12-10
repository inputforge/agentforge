import type { Task } from "./types.ts";

export function unfinishedPrerequisites(task: Task, milestones: ReadonlyMap<string, Task>): Task[] {
  return (task.dependsOn ?? []).flatMap((id) => {
    const prerequisite = milestones.get(id);
    return prerequisite && prerequisite.status !== "done" ? [prerequisite] : [];
  });
}
