import { clsx } from "clsx";
import { House } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";

import { useWorkQueue } from "../../hooks/useWorkQueue";
import { isPageShortcut } from "../../lib/keyboard";
import { useStore } from "../../store";
import type { Project, Thread } from "../../types";
import { PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { NewThreadForm } from "../thread/NewThreadForm";
import { FleetSummary } from "./FleetSummary";
import { InitiativeHandoffs } from "./InitiativeHandoffs";
import { WorkQueue } from "./WorkQueue";

/**
 * The fleet: how much is waiting on you, a composer to start something, then the queue —
 * what needs you, your tasks, what is in progress, what agents finished. With no threads the
 * composer is the page. `c` focuses the composer.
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
  const items = useWorkQueue(threads);
  const idle = threads.length === 0;
  const composer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "c" || !isPageShortcut(event)) return;
      const field = composer.current?.querySelector("textarea");
      if (field) {
        event.preventDefault();
        field.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
      <div className={clsx("mx-auto w-full max-w-180", idle && "my-auto py-8")}>
        {!idle && <FleetSummary threads={threads} items={items} />}
        <div ref={composer} className="px-4 pb-4">
          <NewThreadForm
            projectId={projectId}
            lockProject={!!projectId}
            showHeading={idle}
            onCreated={handleCreated}
          />
        </div>
        {!idle && (
          <div className="space-y-4 pb-8">
            {coordinators.map((thread) => (
              <InitiativeHandoffs key={thread.id} coordinatorId={thread.id} />
            ))}
            <WorkQueue
              items={items}
              showProject={!projectId}
              onSelectCoordinator={handleCoordinator}
            />
          </div>
        )}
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
