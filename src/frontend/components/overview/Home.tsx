import { clsx } from "clsx";
import { House } from "lucide-react";
import { useCallback, useMemo } from "react";
import type { ReactNode } from "react";

import { useWorkQueue } from "../../hooks/useWorkQueue";
import { useStore } from "../../store";
import type { Project, Thread } from "../../types";
import { PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { NewThreadForm } from "../thread/NewThreadForm";
import { InitiativeHandoffs } from "./InitiativeHandoffs";
import { WorkQueue } from "./WorkQueue";

/**
 * Where work is triaged and started. The queue answers what needs you, what is working and
 * what to resume; the composer below it starts something new. With nothing in the queue the
 * composer is the page.
 */
export function HomeContent({ project }: { project?: Project }) {
  const projectId = project?.id;
  const allThreads = useStore((s) => s.threads);
  const openThread = useStore((s) => s.openThread);
  const openInitiative = useStore((s) => s.openInitiative);
  const threads = useMemo(
    () => (projectId ? allThreads.filter((thread) => thread.projectId === projectId) : allThreads),
    [allThreads, projectId],
  );
  const coordinators = useMemo(() => threads.filter((thread) => thread.initiative), [threads]);
  const items = useWorkQueue(threads, projectId);
  const idle = !items.needsYou.length && !items.working.length && !items.recent.length;

  const handleCreated = useCallback(
    (thread: Thread) => {
      // The agent can take a while to start; do not pull the user back from elsewhere.
      const { activeDocId, activeThreadId, newThreadPreset, selectedProjectId } =
        useStore.getState();
      if (
        activeDocId === null &&
        activeThreadId === null &&
        newThreadPreset === null &&
        selectedProjectId === (projectId ?? null)
      ) {
        if (thread.initiative) {
          openInitiative(thread.projectId, thread.id);
        } else {
          openThread(thread.id);
        }
      }
    },
    [openInitiative, openThread, projectId],
  );
  const handleCoordinator = useCallback(
    (coordinatorId: string, assignmentId?: string) => {
      const coordinator = coordinators.find((thread) => thread.id === coordinatorId);
      if (coordinator) {
        openInitiative(coordinator.projectId, coordinatorId, assignmentId);
      }
    },
    [coordinators, openInitiative],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {!idle && (
        <div className="min-h-40 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-180 space-y-4 py-4">
            {coordinators.map((thread) => (
              <InitiativeHandoffs key={thread.id} coordinatorId={thread.id} />
            ))}
            <WorkQueue
              items={items}
              showProject={!projectId}
              onSelectCoordinator={handleCoordinator}
            />
          </div>
        </div>
      )}
      <div
        className={clsx("mx-auto w-full max-w-180 shrink-0 px-4", idle ? "my-auto py-8" : "pb-4")}
      >
        <NewThreadForm
          projectId={projectId}
          lockProject={!!projectId}
          showHeading={idle}
          onCreated={handleCreated}
        />
      </div>
    </div>
  );
}

export function Home({ children }: { children?: ReactNode }) {
  return (
    <div className="flex h-full min-w-0 flex-col">
      <PaneBar>
        <PaneTitle>
          <House size={16} className="text-fg-faint" />
          <PaneHeading>Home</PaneHeading>
        </PaneTitle>
      </PaneBar>
      {children ?? <HomeContent />}
    </div>
  );
}
