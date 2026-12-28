import { useStore } from "../store";

const LOAD_TIMEOUT_MS = 15_000;

function stillLoading(): boolean {
  const { servers, projectsLoaded, threadsLoaded, threadsByServer } = useStore.getState();
  return (
    !projectsLoaded ||
    !threadsLoaded ||
    servers.some(
      ({ id, status }) =>
        status === "connecting" || (status === "connected" && threadsByServer[id] === undefined),
    )
  );
}

function open(threadId: string): boolean {
  const state = useStore.getState();
  if (state.archivedThreads.some(({ id }) => id === threadId)) {
    state.openArchive();
    state.addNotification({
      message: "That thread is archived. Restore it to open it.",
      type: "info",
    });
    return true;
  }
  if (state.systemThread?.id !== threadId && !state.threads.some(({ id }) => id === threadId)) {
    return false;
  }
  state.closeArchive();
  state.closeShell();
  state.openThread(threadId);
  return true;
}

function reportMissing(): void {
  useStore.getState().addNotification({
    message: "Couldn’t find that thread. It was deleted, or it’s on a server that isn’t connected.",
    type: "error",
  });
}

/** A link can arrive while the app is starting, before its thread's server has answered. */
export function openThreadLink(threadId: string): void {
  if (open(threadId)) return;
  if (!stillLoading()) {
    reportMissing();
    return;
  }
  const unsubscribe = useStore.subscribe((state, previous) => {
    if (
      state.threads === previous.threads &&
      state.archivedThreads === previous.archivedThreads &&
      state.servers === previous.servers &&
      state.threadsLoaded === previous.threadsLoaded &&
      state.projectsLoaded === previous.projectsLoaded
    ) {
      return;
    }
    unsubscribe();
    clearTimeout(timer);
    openThreadLink(threadId);
  });
  const timer = setTimeout(() => {
    unsubscribe();
    reportMissing();
  }, LOAD_TIMEOUT_MS);
}
