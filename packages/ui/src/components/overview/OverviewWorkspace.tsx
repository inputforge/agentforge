import { FileDiff } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

import { useWorkQueue } from "../../hooks/useWorkQueue";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { Thread } from "../../types";
import { IconButton } from "../layout/IconButton";
import { ThreadChat } from "../thread/ThreadChat";
import { InitiativeHandoffs } from "./InitiativeHandoffs";
import { InitiativeFeed } from "./InitiativeFeed";
import { MilestoneList } from "./MilestoneList";
import { WorkQueue } from "./WorkQueue";

/** A project with an initiative: its queue and milestones beside the coordinator's chat. */
export function OverviewWorkspace({
  projectId,
  initiatives,
}: {
  projectId: string;
  /** The project's live coordinators; never empty. */
  initiatives: Thread[];
}) {
  const allThreads = useStore((s) => s.threads);
  const archivedThreads = useStore((s) => s.archivedThreads);
  const threads = useMemo(
    () => allThreads.filter((thread) => thread.projectId === projectId),
    [allThreads, projectId],
  );
  const items = useWorkQueue(threads, projectId);
  const selection = useStore((s) => s.dashboardCoordinators[projectId]);
  const selectedId = selection?.threadId;
  const selectCoordinator = useStore((s) => s.selectDashboardCoordinator);
  const openThread = useStore((s) => s.openThread);
  const assignmentId = selection?.assignmentId;
  const coordinator = initiatives.find((thread) => thread.id === selectedId) ?? initiatives[0];
  const coordinatorId = coordinator.id;
  const assignment = assignmentId
    ? (threads.find((thread) => thread.id === assignmentId) ??
      archivedThreads.find((thread) => thread.id === assignmentId))
    : undefined;
  const focusedAssignment =
    assignment?.assignment?.coordinatorId === coordinatorId ? assignment : undefined;

  useEffect(() => {
    if (coordinatorId !== selectedId) {
      selectCoordinator(projectId, coordinatorId);
    }
  }, [coordinatorId, projectId, selectCoordinator, selectedId]);

  useEffect(() => {
    if (coordinator.unread) {
      void api.threads.markRead(coordinatorId).catch(() => undefined);
    }
  }, [coordinatorId, coordinator.unread]);

  const chooseCoordinator = useCallback(
    (id: string, workerId?: string) => {
      selectCoordinator(projectId, id, workerId);
    },
    [projectId, selectCoordinator],
  );
  const openAssignmentDiff = useCallback(() => {
    if (focusedAssignment) {
      openThread(focusedAssignment.id, "diff");
    }
  }, [focusedAssignment, openThread]);
  const openWorker = useCallback(
    (workerId: string) => {
      chooseCoordinator(coordinatorId, workerId);
    },
    [chooseCoordinator, coordinatorId],
  );

  return (
    <div className="flex flex-1 min-h-0 min-w-0">
      <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto py-2">
        <InitiativeHandoffs key={coordinatorId} coordinatorId={coordinatorId} />
        <WorkQueue
          items={items}
          coordinatorId={coordinatorId}
          assignmentId={focusedAssignment?.id}
          onSelectCoordinator={chooseCoordinator}
        />
        <MilestoneList coordinator={coordinator} threads={threads} onOpenWorker={openWorker} />
        <InitiativeFeed key={coordinatorId} coordinator={coordinator} />
      </div>
      <aside
        aria-label="Coordinator chat"
        className="flex w-[42%] min-w-76 max-w-144 shrink-0 min-h-0 flex-col border-l border-line bg-sidebar"
      >
        {focusedAssignment && (
          <div className="shrink-0 border-b border-line px-3 py-2">
            <div className="flex items-center gap-2">
              <p
                className="min-w-0 flex-1 truncate text-sm text-fg-strong"
                title={focusedAssignment.title}
              >
                <span className="mr-2 text-fg-faint">Regarding</span>
                {focusedAssignment.title}
              </p>
              {focusedAssignment.archivedAt === null && (
                <IconButton
                  icon={FileDiff}
                  label="Open assignment diff"
                  onClick={openAssignmentDiff}
                />
              )}
            </div>
            {focusedAssignment.assignment?.report && (
              <p className="mt-1 max-h-20 overflow-y-auto wrap-break-word text-sm leading-5 text-fg-muted">
                {focusedAssignment.assignment.report.summary}
              </p>
            )}
          </div>
        )}
        <div className="min-h-0 min-w-0 flex-1">
          <ThreadChat
            key={coordinator.id}
            threadId={coordinator.id}
            assignment={focusedAssignment}
            showDecision={false}
          />
        </div>
      </aside>
    </div>
  );
}
