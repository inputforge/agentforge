import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { ArrowLeft } from "lucide-react";

import { ArchiveDrawer } from "./components/ArchiveDrawer";
import { IconButton } from "./components/layout/IconButton";
import { PaneBar, PaneHeading, PaneTitle } from "./components/layout/PaneBar";
import { NotificationToast } from "./components/NotificationToast";
import { ProjectSidebar } from "./components/projects/ProjectSidebar";
import { AddProjectDialog } from "./components/projects/AddProjectDialog";
import { SettingsPage } from "./components/settings/SettingsPage";
import { ShellTerminal } from "./components/ShellTerminal";
import { NewThreadPage } from "./components/thread/NewThreadPage";
import { ThreadView } from "./components/thread/ThreadView";
import { ProjectDocPage } from "./components/overview/ProjectDocPage";
import { ProjectOverview } from "./components/overview/ProjectOverview";
import { Home } from "./components/overview/Home";
import { Welcome } from "./components/overview/Welcome";
import { SessionSocketProvider } from "./hooks/useSessionSocket";
import { selectSelectedProject, useStore } from "./store";

/** The content pane: a thread, a new-thread form, or the selection's overview. */
function Workspace() {
  const loaded = useStore((s) => s.projectsLoaded && s.threadsLoaded);
  const hasProjects = useStore((s) => s.projects.length > 0);
  const project = useStore(selectSelectedProject);
  const threadOpen = useStore((s) => s.activeThreadId !== null);
  const activeDocId = useStore((s) => s.activeDocId);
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
  if (threadOpen) {
    return <ThreadView />;
  }
  if (project && activeDocId) {
    return <ProjectDocPage key={activeDocId} project={project} docId={activeDocId} />;
  }
  return project ? <ProjectOverview key={project.id} project={project} /> : <Home />;
}

export function App() {
  const fetchAll = useStore((s) => s.fetchAll);
  const shellProjectId = useStore((s) => s.shellProjectId);
  const closeShell = useStore((s) => s.closeShell);
  const isArchiveOpen = useStore((s) => s.isArchiveOpen);
  const openArchive = useStore((s) => s.openArchive);
  const closeArchive = useStore((s) => s.closeArchive);
  const isSettingsOpen = useStore((s) => s.isSettingsOpen);
  const isAddProjectOpen = useStore((s) => s.isAddProjectOpen);
  const closeSettings = useStore((s) => s.closeSettings);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const restoreSettingsFocus = useRef(false);
  const handleOpenArchive = useCallback(() => void openArchive(), [openArchive]);
  const handleCloseSettings = useCallback(() => {
    restoreSettingsFocus.current = true;
    closeSettings();
  }, [closeSettings]);

  useLayoutEffect(() => {
    if (!isSettingsOpen && restoreSettingsFocus.current) {
      restoreSettingsFocus.current = false;
      settingsButton.current?.focus();
    }
  }, [isSettingsOpen]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  return (
    <SessionSocketProvider>
      {/* Two panes, each owning its top edge: no window-wide header. */}
      <div className="relative h-full flex bg-canvas overflow-hidden">
        <div inert={isSettingsOpen} className="flex min-w-0 flex-1">
          <ProjectSidebar settingsButton={settingsButton} onOpenArchive={handleOpenArchive} />
          <main className="flex-1 min-w-0 overflow-hidden">
            <Workspace />
          </main>
        </div>
        {isSettingsOpen && <SettingsPage onClose={handleCloseSettings} />}
      </div>
      {isArchiveOpen && <ArchiveDrawer onClose={closeArchive} />}
      {shellProjectId && (
        <ShellTerminal key={shellProjectId} projectId={shellProjectId} onClose={closeShell} />
      )}
      {isAddProjectOpen && <AddProjectDialog />}
      <NotificationToast />
    </SessionSocketProvider>
  );
}
