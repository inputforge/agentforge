import { useCallback, useLayoutEffect, useState } from "react";

import { useStore } from "../store";

type Location = Pick<
  ReturnType<typeof useStore.getState>,
  "activeThreadId" | "activeOutput" | "selectedProjectId"
>;

interface History {
  entries: Location[];
  index: number;
}

function sameLocation(a: Location, b: Location) {
  return (
    a.activeThreadId === b.activeThreadId &&
    a.selectedProjectId === b.selectedProjectId &&
    a.activeOutput?.id === b.activeOutput?.id &&
    a.activeOutput?.kind === b.activeOutput?.kind &&
    a.activeOutput?.revision === b.activeOutput?.revision &&
    a.activeOutput?.returnThreadId === b.activeOutput?.returnThreadId
  );
}

function visit(history: History, state: ReturnType<typeof useStore.getState>): History {
  if (!state.projectsLoaded || !state.threadsLoaded || state.newThreadPreset) return history;
  const current = history.entries[history.index];
  if (current && sameLocation(current, state)) return history;
  const { activeThreadId, activeOutput, selectedProjectId } = state;
  const entries = history.entries.slice(0, history.index + 1).slice(-99);
  entries.push({ activeThreadId, activeOutput, selectedProjectId });
  return { entries, index: entries.length - 1 };
}

/** Record destinations, including jumps from notifications and links in a conversation.
 * Replaying them uses the same store actions that load data and mark a thread read. */
export function useWorkspaceHistory() {
  const projects = useStore((s) => s.projects);
  const threads = useStore((s) => s.threads);
  const composing = useStore((s) => s.newThreadPreset !== null);
  const [history, setHistory] = useState<History>(() =>
    visit({ entries: [], index: -1 }, useStore.getState()),
  );

  useLayoutEffect(
    () =>
      useStore.subscribe((state, previous) => {
        if (
          state.projectsLoaded !== previous.projectsLoaded ||
          state.threadsLoaded !== previous.threadsLoaded ||
          state.newThreadPreset !== previous.newThreadPreset ||
          !sameLocation(state, previous)
        ) {
          setHistory((old) => visit(old, state));
        }
      }),
    [],
  );

  // Skip removed projects and archived threads, even if they went away while a
  // different pane was open. A new-thread form sits over the previous destination.
  function nextIndex(direction: -1 | 1) {
    const location = history.entries[history.index];
    for (let i = history.index + direction; history.entries[i]; i += direction) {
      const item = history.entries[i];
      if (sameLocation(item, location)) continue;
      if (item.selectedProjectId && !projects.some((p) => p.id === item.selectedProjectId))
        continue;
      if (item.activeThreadId && !threads.some((t) => t.id === item.activeThreadId)) continue;
      return i;
    }
    return -1;
  }
  const previous = nextIndex(-1);
  const next = nextIndex(1);
  const go = useCallback(
    (index: number) => {
      const state = useStore.getState();
      if (state.newThreadPreset) {
        state.closeNewThread();
        return;
      }
      const item = history.entries[index];
      if (!item) return;
      setHistory({ entries: history.entries, index });
      const { activeThreadId, activeOutput, selectedProjectId } = item;
      if (activeThreadId) state.openThread(activeThreadId);
      else if (activeOutput && selectedProjectId) {
        state.openOutput(
          { ...activeOutput, projectId: selectedProjectId },
          activeOutput.returnThreadId,
        );
      } else state.selectProject(selectedProjectId);
    },
    [history.entries],
  );

  const back = useCallback(() => go(previous), [go, previous]);
  const forward = useCallback(() => go(next), [go, next]);
  return {
    back,
    forward,
    canGoBack: composing || previous >= 0,
    canGoForward: !composing && next >= 0,
  };
}
