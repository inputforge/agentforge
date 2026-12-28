import { Terminal } from "lucide-react";
import { useCallback, useMemo } from "react";

import { useStore } from "../../store";
import type { Project } from "../../types";
import { ProjectMark } from "../projects/ProjectMark";
import { NewThreadButton } from "../layout/NewThreadButton";
import { IconButton } from "../layout/IconButton";
import { PaneActions, PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { HomeContent } from "./Home";
import { OverviewWorkspace } from "./OverviewWorkspace";

/** One project: its initiative when it has one, otherwise Home scoped to it. */
export function ProjectOverview({ project }: { project: Project }) {
  const openShell = useStore((s) => s.openShell);
  const handleShell = useCallback(() => openShell(project.id), [openShell, project.id]);

  const threads = useStore((s) => s.threads);
  const initiatives = useMemo(
    () => threads.filter((thread) => thread.projectId === project.id && thread.initiative),
    [project.id, threads],
  );
  // Home's composer already starts threads.
  const hasInitiative = initiatives.length > 0;

  return (
    <div className="flex flex-col h-full min-w-0">
      <PaneBar>
        <PaneTitle>
          <ProjectMark project={project} />
          <PaneHeading>{project.name}</PaneHeading>
        </PaneTitle>
        <PaneActions>
          <IconButton
            icon={Terminal}
            label="Open a shell in the project checkout"
            onClick={handleShell}
          />
          {hasInitiative && (
            <>
              <span className="w-px h-4 mx-1 bg-line" />
              <NewThreadButton projectId={project.id} />
            </>
          )}
        </PaneActions>
      </PaneBar>
      {hasInitiative ? (
        <OverviewWorkspace projectId={project.id} initiatives={initiatives} />
      ) : (
        <HomeContent project={project} />
      )}
    </div>
  );
}
