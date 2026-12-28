import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { ArrowLeft } from "lucide-react";

import { ArchiveDrawer } from "./components/ArchiveDrawer";
import { IconButton } from "./components/layout/IconButton";
import { PaneBar, PaneHeading, PaneTitle } from "./components/layout/PaneBar";
import { NotificationToast } from "./components/NotificationToast";
import { AppSidebar } from "./components/layout/AppSidebar";
import { SidebarFooter } from "./components/layout/SidebarFooter";
import { ProjectSection } from "./components/projects/ProjectSidebar";
import { ThreadFilterMenu } from "./components/projects/ThreadFilterMenu";
import { AddProjectDialog } from "./components/projects/AddProjectDialog";
import { SettingsPage } from "./components/settings/SettingsPage";
import { ShellTerminal } from "./components/ShellTerminal";
import { NewThreadPage } from "./components/thread/NewThreadPage";
import { ThreadView } from "./components/thread/ThreadView";
import { ProjectFilePage } from "./components/overview/ProjectFilePage";
import { ProjectDocPage } from "./components/overview/ProjectDocPage";
import { ProjectOverview } from "./components/overview/ProjectOverview";
import { Home } from "./components/overview/Home";
import { Welcome } from "./components/overview/Welcome";
import { SessionSocketProvider } from "./hooks/useSessionSocket";
import { COMPACT_WINDOW, selectSelectedProject, useStore } from "./store";

/** The content pane: a thread, a new-thread form, or the selection's overview. */
function Workspace() {
  const loaded = useStore((s) => s.projectsLoaded && s.threadsLoaded);
  const hasProjects = useStore((s) => s.projects.length > 0);
  const project = useStore(selectSelectedProject);
  const threadId = useStore((s) => s.activeThreadId);
  const activeOutput = useStore((s) => s.activeOutput);
  const newThreadPreset = useStore((s) => s.newThreadPreset);
  const closeNewThread = useStore((s) => s.closeNewThread);

  if (!loaded) {
    return null;
  }
  if (newThreadPreset) {
    const { projectId, planMode, prompt } = newThreadPreset;
    return (
      <div className="flex flex-col h-full">
        <PaneBar>
          <PaneTitle>
            <IconButton icon={ArrowLeft} label="Back" onClick={closeNewThread} />
            <PaneHeading>New thread</PaneHeading>
          </PaneTitle>
        </PaneBar>
        <div className="flex-1 min-h-0">
          <NewThreadPage
            key={JSON.stringify([projectId, planMode, prompt])}
            preset={newThreadPreset}
          />
        </div>
      </div>
    );
  }
  if (!hasProjects) {
    return (
      <Home>
        <Welcome />
      </Home>
    );
  }
  if (threadId) {
    return <ThreadView key={threadId} />;
  }
  if (project && activeOutput) {
    const key = JSON.stringify([
      project.id,
      activeOutput.kind,
      activeOutput.id,
      activeOutput.returnThreadId,
    ]);
    return activeOutput.kind === "file" ? (
      <ProjectFilePage
        key={key}
        project={project}
        fileId={activeOutput.id}
        revision={activeOutput.revision}
      />
    ) : (
      <ProjectDocPage
        key={key}
        project={project}
        docId={activeOutput.id}
        revision={activeOutput.revision}
      />
    );
  }
  return project ? <ProjectOverview key={project.id} project={project} /> : <Home />;
}

const threadFilter = <ThreadFilterMenu />;

function sidebarSections(query: string) {
  return <ProjectSection query={query} />;
}

export function App() {
  const fetchAll = useStore((s) => s.fetchAll);
  const setSidebarSize = useStore((s) => s.setSidebarSize);
  useLayoutEffect(() => {
    const media = window.matchMedia(COMPACT_WINDOW);
    const update = () => setSidebarSize(media.matches ? "compact" : "wide");
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [setSidebarSize]);
  const shellProjectId = useStore((s) => s.shellProjectId);
  const closeShell = useStore((s) => s.closeShell);
  const isArchiveOpen = useStore((s) => s.isArchiveOpen);
  const closeArchive = useStore((s) => s.closeArchive);
  const isSettingsOpen = useStore((s) => s.isSettingsOpen);
  const isAddProjectOpen = useStore((s) => s.isAddProjectOpen);
  const closeSettings = useStore((s) => s.closeSettings);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const footer = useMemo(
    () => <SidebarFooter settingsButton={settingsButton} archiveButton={archiveButton} />,
    [],
  );
  const restoreFocus = useRef<HTMLButtonElement | null>(null);
  const handleCloseSettings = useCallback(() => {
    restoreFocus.current = settingsButton.current;
    closeSettings();
  }, [closeSettings]);

  const handleCloseArchive = useCallback(() => {
    restoreFocus.current = archiveButton.current;
    closeArchive();
  }, [closeArchive]);

  useLayoutEffect(() => {
    if (!isSettingsOpen && !isArchiveOpen) {
      const target = restoreFocus.current;
      if (target) {
        const control = target.checkVisibility()
          ? target
          : document.querySelector<HTMLElement>(".app-sidebar[data-collapsed] button");
        control?.focus({ preventScroll: true });
      }
      restoreFocus.current = null;
    }
  }, [isSettingsOpen, isArchiveOpen]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  return (
    <SessionSocketProvider>
      {/* Two panes, each owning its top edge: no window-wide header. */}
      <div className="relative h-full flex bg-canvas overflow-hidden">
        <div
          inert={isSettingsOpen || isArchiveOpen || isAddProjectOpen}
          className="isolate flex min-w-0 flex-1"
        >
          <AppSidebar filter={threadFilter} footer={footer}>
            {sidebarSections}
          </AppSidebar>
          <main className="flex-1 min-w-0 overflow-hidden">
            <Workspace />
          </main>
        </div>
        {isSettingsOpen && <SettingsPage onClose={handleCloseSettings} />}
      </div>
      {isArchiveOpen && <ArchiveDrawer onClose={handleCloseArchive} />}
      {shellProjectId && (
        <ShellTerminal key={shellProjectId} projectId={shellProjectId} onClose={closeShell} />
      )}
      {isAddProjectOpen && <AddProjectDialog />}
      <NotificationToast />
    </SessionSocketProvider>
  );
}
