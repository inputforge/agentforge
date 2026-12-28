import { useEffect } from "react";
import type { ReactNode } from "react";

import { BRIDGE_KEY, LOCAL_SERVER_ID, type ClientEvent } from "@agentforge/common/ipc";
import type { ServerEvent } from "@agentforge/common/rpc";
import { api } from "../lib/api";
import { openThreadLink } from "../lib/openThreadLink";
import { useStore } from "../store";

function handleClientEvent(event: ClientEvent): void {
  const store = useStore.getState();
  switch (event.type) {
    case "servers-updated": {
      store.setServers(event.servers);
      break;
    }
    case "focus-thread": {
      // An OS notification was clicked; main has focused the window, routing is ours.
      store.openThread(event.threadId);
      break;
    }
    case "open-thread-link": {
      openThreadLink(event.threadId);
      break;
    }
  }
}

function handleEvent(serverId: string, event: ServerEvent): void {
  const store = useStore.getState();
  switch (event.type) {
    case "thread-updated": {
      const startedInitiative =
        event.thread.initiative &&
        !store.threads.find((thread) => thread.id === event.thread.id)?.initiative;
      store.upsertThread(event.thread, serverId);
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
    case "navigate": {
      // Only the local server's system chat drives this window; a server this one is paired
      // to as a remote has no say over it.
      if (serverId === LOCAL_SERVER_ID) {
        store.navigate(event.target);
      }
      break;
    }
    case "system-updated": {
      if (serverId === LOCAL_SERVER_ID) {
        store.setSystemThread(event.thread);
      }
      break;
    }
    case "threads-sync": {
      store.setThreads(serverId, event.threads, event.archivedThreads);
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
      const { notification } = event;
      if (
        notification.type === "agent-done" &&
        notification.threadId === store.activeThreadId &&
        !store.newThreadPreset &&
        !store.isSettingsOpen &&
        !store.isArchiveOpen
      )
        break;
      store.addNotification(notification);
      break;
    }
    case "projects-updated": {
      store.setProjects(serverId, event.projects);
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
    case "artifact-updated":
      store.upsertFile(event.artifact);
      break;
    case "delegations-updated":
      store.refreshDelegations(event.parentId);
      break;
    case "doc-updated": {
      store.upsertDoc(event.doc);
      break;
    }
    case "devices-updated": {
      store.setDevices(serverId, event.devices);
      break;
    }
    case "server-updated": {
      store.setServerInfo(serverId, event.info);
      break;
    }
  }
}

/**
 * Subscribes the store to every server's events, and main's own, for the lifetime of the
 * app. Connections are main's concern: a server that drops and returns shows up here as a
 * `servers-updated` status change, and the store reloads it.
 */
export function SessionSocketProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const offServer = window[BRIDGE_KEY].onEvent(handleEvent);
    const offClient = window[BRIDGE_KEY].onClientEvent(handleClientEvent);
    void api.links.ready().then((threadId) => threadId && openThreadLink(threadId));
    return () => {
      offServer();
      offClient();
    };
  }, []);
  return <>{children}</>;
}
