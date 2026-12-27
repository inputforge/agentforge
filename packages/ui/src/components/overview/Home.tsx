import { House } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";

import { useWorkQueue } from "../../hooks/useWorkQueue";
import { isPageShortcut } from "../../lib/keyboard";
import { useStore } from "../../store";
import type { Project, ProjectThread } from "../../types";
import { ChatAside } from "../layout/ChatAside";
import { PaneActions, PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { NewThreadForm } from "../thread/NewThreadForm";
import { FleetSummary } from "./FleetSummary";
import { InitiativeHandoffs } from "./InitiativeHandoffs";
import { SystemChat, SystemChatActions, SystemChatStart } from "./SystemChat";
import { WorkQueue } from "./WorkQueue";

/**
 * The fleet: how much is waiting on you, then the queue — what needs you, your tasks, what is
 * in progress, what agents finished — under a floating bar. On Home the bar talks to the
 * system chat, which moves beside the queue once a conversation exists; in a project it starts
 * a thread there. With no threads the bar, or the conversation, is the page. `c` focuses it.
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
    (thread: ProjectThread) => {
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

  const systemThread = useStore((s) => s.systemThread);
  // The system chat takes the side once a conversation exists; before that it is only a bar.
  const sideChat = !project && systemThread !== null && !idle;

  const bar = project ? (
    <NewThreadForm
      projectId={project.id}
      lockProject
      showHeading={idle}
      floating
      onCreated={handleCreated}
    />
  ) : idle ? (
    <SystemChat layout="page" />
  ) : (
    <SystemChatStart />
  );

  if (idle) {
    return (
      <div ref={composer} className="flex min-h-0 flex-1 flex-col">
        {project ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div className="mx-auto my-auto w-full max-w-180 px-4 py-8">{bar}</div>
          </div>
        ) : (
          bar
        )}
      </div>
    );
  }
  return (
    <div ref={composer} className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto w-full max-w-180">
          <FleetSummary threads={threads} items={items} />
          <div className="space-y-4 pb-4">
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
        {!sideChat && (
          // Sticky rather than absolute: the queue scrolls beneath it, and its end still clears it.
          <div className="sticky bottom-0 mt-auto px-4 pb-4">
            <div className="mx-auto max-w-180">{bar}</div>
          </div>
        )}
      </div>
      {sideChat && (
        <ChatAside label="System chat">
          <SystemChat layout="side" />
        </ChatAside>
      )}
    </div>
  );
}

export function Home({ children }: { children?: ReactNode }) {
  const systemThread = useStore((s) => s.systemThread);
  return (
    <div className="flex h-full min-w-0 flex-col">
      <PaneBar>
        <PaneTitle>
          <House size={16} className="text-fg-faint" />
          <PaneHeading>Home</PaneHeading>
        </PaneTitle>
        {systemThread && !children && (
          <PaneActions>
            <SystemChatActions thread={systemThread} />
          </PaneActions>
        )}
      </PaneBar>
      {children ?? <HomeContent />}
    </div>
  );
}
