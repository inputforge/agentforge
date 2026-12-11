import { clsx } from "clsx";
import { ArrowUpRight, FileDiff } from "lucide-react";
import { useCallback } from "react";

import { assignmentStatusView } from "../../lib/threadStatus";
import { useStore } from "../../store";
import type { Task, Thread } from "../../types";

const NO_TASKS: Task[] = [];

const milestoneStatus = {
  done: { label: "Done", color: "text-success" },
  in_progress: { label: "In progress", color: "text-running" },
  todo: { label: "Planned", color: "text-fg-faint" },
};

function AssignmentRow({ worker, milestone }: { worker: Thread; milestone?: Task }) {
  const openThread = useStore((s) => s.openThread);
  const status = assignmentStatusView(worker);
  const report = worker.assignment?.report;
  const isLive = worker.archivedAt === null;
  const openChat = useCallback(() => openThread(worker.id), [openThread, worker.id]);
  const openDiff = useCallback(() => openThread(worker.id, "diff"), [openThread, worker.id]);

  return (
    <li className="space-y-2 rounded border border-line bg-raised p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium wrap-break-word text-fg-strong">{worker.title}</p>
          {milestone && milestone.title !== worker.title && (
            <p className="mt-1 text-xs wrap-break-word text-fg-faint">{milestone.title}</p>
          )}
        </div>
        <span className={clsx("shrink-0 text-xs", status.color)}>{status.label}</span>
      </div>
      {report && (
        <p className="text-sm leading-5 wrap-break-word whitespace-pre-wrap text-fg-muted">
          {report.summary}
        </p>
      )}
      <details className="text-xs text-fg-faint">
        <summary className="cursor-pointer hover:text-fg">Assignment brief</summary>
        <p className="mt-1 leading-5 wrap-break-word whitespace-pre-wrap">
          {worker.assignment?.brief}
        </p>
      </details>
      {isLive && (
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary px-2" onClick={openChat}>
            <ArrowUpRight size={16} /> Worker chat
          </button>
          <button className="btn-secondary px-2" onClick={openDiff}>
            <FileDiff size={16} /> Diff
          </button>
        </div>
      )}
    </li>
  );
}

export function InitiativeOverview({ coordinator }: { coordinator: Thread }) {
  const live = useStore((s) => s.threads);
  const archived = useStore((s) => s.archivedThreads);
  const milestones = useStore((s) => s.tasksByThread[coordinator.id]) ?? NO_TASKS;
  const initiative = coordinator.initiative;
  if (!initiative) {
    return null;
  }
  const workers = [...live, ...archived].filter(
    (worker) => worker.assignment?.coordinatorId === coordinator.id,
  );
  // oxlint-disable-next-line unicorn/no-array-sort -- The renderer targets ES2022 and filter returns a fresh array.
  workers.sort((a, b) => assignmentStatusView(a).priority - assignmentStatusView(b).priority);
  const completed = milestones.filter((task) => task.status === "done").length;

  return (
    <aside aria-label="Initiative overview" className="h-full overflow-y-auto bg-sidebar p-4">
      <section className="mb-4">
        <h2 className="section-label mb-2">Goal</h2>
        <p className="text-sm leading-5 wrap-break-word whitespace-pre-wrap text-fg-strong">
          {initiative.goal}
        </p>
      </section>
      <section className="mb-4">
        <h2 className="section-label mb-2 flex items-center justify-between gap-2">
          Milestones
          {milestones.length > 0 && (
            <span>
              {completed} / {milestones.length} done
            </span>
          )}
        </h2>
        {milestones.length === 0 ? (
          <p className="text-sm text-fg-muted">
            Milestones appear as the coordinator plans the work.
          </p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {milestones.map((task) => (
              <li key={task.id} className="flex items-start justify-between gap-2 py-2">
                <span className="text-sm wrap-break-word text-fg">{task.title}</span>
                <span className={clsx("shrink-0 text-xs", milestoneStatus[task.status].color)}>
                  {milestoneStatus[task.status].label}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="section-label mb-2">Assignments</h2>
        {workers.length === 0 ? (
          <p className="text-sm text-fg-muted">Workers appear as the coordinator delegates.</p>
        ) : (
          <ul className="space-y-2">
            {workers.map((worker) => (
              <AssignmentRow
                key={worker.id}
                worker={worker}
                milestone={milestones.find((task) => task.id === worker.assignment?.taskId)}
              />
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
