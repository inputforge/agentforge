import { clsx } from "clsx";
import { ChevronRight, Circle, CircleCheck, CircleDot } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { unfinishedPrerequisites } from "@agentforge/common/milestones";
import { useStore } from "../../store";
import type { Task, TaskStatus, Thread } from "../../types";

const NO_TASKS: Task[] = [];

const STATUS: Record<TaskStatus, { icon: LucideIcon; color: string }> = {
  done: { color: "text-success", icon: CircleCheck },
  in_progress: { color: "text-running", icon: CircleDot },
  todo: { color: "text-fg-faint", icon: Circle },
};

function MilestoneRow({
  task,
  waitingOn,
  worker,
  onOpenWorker,
}: {
  task: Task;
  waitingOn?: string;
  worker?: Thread;
  onOpenWorker: (workerId: string) => void;
}) {
  const { icon: Icon, color } = STATUS[task.status];
  const open = useCallback(() => {
    if (worker) {
      onOpenWorker(worker.id);
    }
  }, [onOpenWorker, worker]);
  return (
    <li>
      <button
        type="button"
        disabled={!worker}
        onClick={open}
        title={
          waitingOn ? `Waiting on ${waitingOn}` : worker ? `Review ${worker.title}` : task.title
        }
        className="group flex h-8 w-full items-center gap-3 px-4 text-left text-sm enabled:hover:bg-hover"
      >
        <Icon size={16} className={clsx("shrink-0", color)} />
        <span
          className={clsx(
            "min-w-0 flex-1 truncate",
            task.status === "done" ? "text-fg-muted" : "text-fg",
          )}
        >
          {task.title}
        </span>
        {waitingOn && (
          <span className="max-w-2/5 shrink-0 truncate text-xs text-attention">
            Waiting on {waitingOn}
          </span>
        )}
        {worker && !waitingOn && (
          <span className="max-w-2/5 shrink-0 truncate text-fg-faint group-hover:text-accent">
            {worker.title}
          </span>
        )}
      </button>
    </li>
  );
}

/**
 * The selected initiative's milestones, in the order work happens: what is moving, what is
 * next, and what is finished (folded away). A milestone with a worker opens its review.
 */
export function MilestoneList({
  coordinator,
  threads,
  onOpenWorker,
}: {
  coordinator: Thread;
  threads: Thread[];
  onOpenWorker: (workerId: string) => void;
}) {
  const tasks = useStore((s) => s.tasksByThread[coordinator.id] ?? NO_TASKS);
  const [showDone, setShowDone] = useState(false);
  const toggleDone = useCallback(() => setShowDone((value) => !value), []);
  const workerByTask = useMemo(() => {
    const map = new Map<string, Thread>();
    for (const thread of threads) {
      const { assignment } = thread;
      if (assignment?.coordinatorId === coordinator.id && assignment.taskId) {
        map.set(assignment.taskId, thread);
      }
    }
    return map;
  }, [coordinator.id, threads]);
  const milestones = new Map(tasks.map((task) => [task.id, task]));
  const waitingOn = new Map<string, string>();
  const todo = tasks.filter((task) => task.status === "todo");
  for (const task of todo) {
    const blockers = unfinishedPrerequisites(task, milestones);
    if (blockers.length) waitingOn.set(task.id, blockers.map(({ title }) => title).join(", "));
  }
  const ordered = [
    ...tasks.filter((task) => task.status === "in_progress"),
    ...todo.filter((task) => !waitingOn.has(task.id)),
    ...todo.filter((task) => waitingOn.has(task.id)),
  ];
  const done = tasks.filter((task) => task.status === "done");

  if (tasks.length === 0) {
    return null;
  }
  const row = (task: Task) => (
    <MilestoneRow
      key={task.id}
      task={task}
      waitingOn={waitingOn.get(task.id)}
      worker={workerByTask.get(task.id)}
      onOpenWorker={onOpenWorker}
    />
  );
  return (
    <section>
      <h2 className="flex h-8 items-center gap-2 px-4">
        <span className="section-label shrink-0">Milestones</span>
        <span className="text-xs text-fg-faint">
          {done.length}/{tasks.length}
        </span>
        <span className="min-w-0 truncate text-sm text-fg-muted">{coordinator.title}</span>
      </h2>
      {ordered.length > 0 && <ul className="divide-y divide-line/60">{ordered.map(row)}</ul>}
      {done.length > 0 && (
        <>
          <button
            type="button"
            onClick={toggleDone}
            aria-expanded={showDone}
            className="flex h-8 w-full items-center gap-3 px-4 text-left text-xs text-fg-faint hover:bg-hover hover:text-fg"
          >
            <ChevronRight size={16} className={clsx("shrink-0", showDone && "rotate-90")} />
            {done.length} done
          </button>
          {showDone && <ul className="divide-y divide-line/60">{done.map(row)}</ul>}
        </>
      )}
    </section>
  );
}
