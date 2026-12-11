import { useEffect } from "react";
import type { ReactNode } from "react";

import { BRIDGE_KEY } from "@agentforge/common/ipc";
import type { SessionEvent } from "@agentforge/common/ipc";
import { api } from "../lib/api";
import { useStore } from "../store";

function handleEvent(event: SessionEvent): void {
  const store = useStore.getState();
  switch (event.type) {
    case "thread-updated": {
      const startedInitiative =
        event.thread.initiative &&
        !store.threads.find((thread) => thread.id === event.thread.id)?.initiative;
      store.upsertThread(event.thread);
      if (startedInitiative && store.activeThreadId === event.thread.id) {
        store.showPanel("initiative");
      }
      // A turn that ends while its thread is open has been seen already.
      if (
        event.thread.unread &&
        !store.newThreadPreset &&
        store.activeThreadId === event.thread.id
      ) {
        void api.threads.markRead(event.thread.id).catch(() => {
          /* stays unread until the next open */
        });
      }
      break;
    }
    case "threads-sync": {
      store.setThreads(event.threads, event.archivedThreads);
      break;
    }
    case "tasks-updated": {
      store.setThreadTasks(event.threadId, event.tasks);
      break;
    }
    case "chat-updated": {
      store.setChat(event.threadId, event.state);
      break;
    }
    case "diff-updated": {
      store.setDiff(event.threadId, event.diff);
      break;
    }
    case "notification": {
      store.addNotification(event.notification);
      break;
    }
    case "projects-updated": {
      store.setProjects(event.projects);
      break;
    }
    case "branches-updated": {
      void store.fetchBranches(event.projectId);
      break;
    }
    case "initiative-activity-updated": {
      store.refreshInitiativeActivity(event.coordinatorId);
      break;
    }
    case "doc-updated": {
      store.upsertDoc(event.doc);
      break;
    }
    case "focus-thread": {
      // An OS notification was clicked; main has focused the window, routing is ours.
      store.openThread(event.threadId);
      break;
    }
  }
}

/**
 * Subscribes the store to main's app events for the lifetime of the app.
 *
 * There is no socket and no connection to lose: the bridge is an in-process IPC channel
 * that exists as long as the renderer does.
 */
export function SessionSocketProvider({ children }: { children: ReactNode }) {
  useEffect(() => window[BRIDGE_KEY].onEvent(handleEvent), []);
  return <>{children}</>;
}
