import { useCallback } from "react";

import { useStore } from "../store";
import type { Project } from "../types";

/** Return to the thread that opened this revision, unless it has since closed. */
export function useOutputBack(project: Project) {
  const thread = useStore((s) => s.threads.find((t) => t.id === s.activeOutput?.returnThreadId));
  const selectProject = useStore((s) => s.selectProject);
  const openThread = useStore((s) => s.openThread);
  const back = useCallback(() => {
    if (thread) openThread(thread.id);
    else selectProject(project.id);
  }, [thread, openThread, selectProject, project.id]);
  return { back, backLabel: `Back to ${thread?.title ?? project.name}` };
}
