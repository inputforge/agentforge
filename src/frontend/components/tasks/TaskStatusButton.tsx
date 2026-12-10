import { clsx } from "clsx";
import { useCallback } from "react";
import type { MouseEvent } from "react";

import { useStore } from "../../store";
import type { Task, TaskStatus } from "../../types";
import { TASK_COLUMN_META } from "../../types";

const NEXT: Record<TaskStatus, TaskStatus> = {
  done: "todo",
  in_progress: "done",
  todo: "in_progress",
};

/** Cycles todo → in progress → done. Starting a task puts the thread's agent on it. */
export function TaskStatusButton({ task }: { task: Task }) {
  const moveTask = useStore((s) => s.moveTask);
  const meta = TASK_COLUMN_META[task.status];
  const Icon = meta.icon;
  const handleClick = useCallback(
    (e: MouseEvent) => {
      e.stopPropagation();
      void moveTask(task.id, NEXT[task.status]);
    },
    [moveTask, task.id, task.status],
  );
  return (
    <button
      className={clsx("flex-shrink-0 hover:text-accent transition-colors", meta.color)}
      onClick={handleClick}
      title={
        task.status === "todo"
          ? "Start: the agent works on this task"
          : task.status === "in_progress"
            ? "Mark done"
            : "Reopen"
      }
    >
      <Icon size={16} strokeWidth={1.5} />
    </button>
  );
}
