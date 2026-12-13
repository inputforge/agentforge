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

/**
 * Cycles todo → in progress → done. Starting a task puts the thread's agent on it. A task
 * handed to the user is only done or not, and finishing it tells the agent.
 */
export function TaskStatusButton({ task }: { task: Task }) {
  const moveTask = useStore((s) => s.moveTask);
  const meta = TASK_COLUMN_META[task.status];
  const Icon = meta.icon;
  const forUser = task.assignee === "user";
  const next = forUser ? (task.status === "done" ? "todo" : "done") : NEXT[task.status];
  const handleClick = useCallback(
    (e: MouseEvent) => {
      e.stopPropagation();
      void moveTask(task.id, next);
    },
    [moveTask, next, task.id],
  );
  return (
    <button
      className={clsx("flex-shrink-0 hover:text-accent transition-colors", meta.color)}
      onClick={handleClick}
      title={
        next === "in_progress"
          ? "Start: the agent works on this task"
          : next === "done"
            ? forUser
              ? "Mark done and tell the agent"
              : "Mark done"
            : "Reopen"
      }
    >
      <Icon size={16} strokeWidth={1.5} />
    </button>
  );
}
