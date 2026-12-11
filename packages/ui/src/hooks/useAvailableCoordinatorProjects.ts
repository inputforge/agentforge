import { useMemo } from "react";

import { useStore } from "../store";

export function useAvailableCoordinatorProjects() {
  const projects = useStore((s) => s.projects);
  const threads = useStore((s) => s.threads);
  return useMemo(() => {
    const occupied = new Set(
      threads.filter((thread) => thread.initiative).map((thread) => thread.projectId),
    );
    return projects.filter((project) => !occupied.has(project.id));
  }, [projects, threads]);
}
