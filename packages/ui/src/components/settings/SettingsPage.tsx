import { SiGithub, SiLinear } from "@icons-pack/react-simple-icons";
import {
  ArrowLeft,
  Bot,
  FolderGit2,
  Network,
  Palette,
  PanelLeft,
  Plus,
  Server,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { LOCAL_SERVER_ID } from "@agentforge/common/ipc";
import { isPinned, useStore } from "../../store";
import { IconButton } from "../layout/IconButton";
import { PaneActions, PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { SidebarFrame } from "../layout/SidebarFrame";
import { SidebarItem } from "../layout/SidebarItem";
import { SidebarSection } from "../layout/SidebarSection";
import { Select } from "../ui/Select";
import { AgentSettings } from "./AgentSettings";
import { AppearanceSettings } from "./AppearanceSettings";
import { IntegrationSettings } from "./IntegrationSettings";
import { ProjectSettings } from "./ProjectSettings";
import { ServerSettings } from "./ServerSettings";
import { ServersSettings } from "./ServersSettings";

const groups = [
  {
    name: "App settings",
    scope: "app",
    sections: [
      { id: "app-appearance", label: "Appearance", icon: Palette },
      { id: "app-servers", label: "Servers", icon: Network },
    ],
  },
  {
    name: "Server settings",
    scope: "server",
    sections: [
      { id: "server-general", label: "General", icon: Server },
      { id: "server-agents", label: "Agents", icon: Bot },
      { id: "server-github", label: "GitHub", icon: SiGithub, provider: "github" },
      { id: "server-linear", label: "Linear", icon: SiLinear, provider: "linear" },
    ],
  },
  {
    name: "Project settings",
    scope: "project",
    sections: [
      { id: "project-general", label: "General", icon: FolderGit2 },
      { id: "project-github", label: "GitHub", icon: SiGithub, provider: "github" },
      { id: "project-linear", label: "Linear", icon: SiLinear, provider: "linear" },
    ],
  },
] as const;

type Section = (typeof groups)[number]["sections"][number];

export function SettingsPage({ onClose }: { onClose: () => void }) {
  const pinned = useStore((s) => isPinned(s.sidebarLayout, "navigation"));
  const overlayOpen = useStore((s) => s.sidebarOverlay === "navigation");
  const toggle = useStore((s) => s.toggleNavigation);
  const dismiss = useStore((s) => s.dismissSidebar);
  const expanded = pinned || overlayOpen;
  const projects = useStore((s) => s.projects);
  const servers = useStore((s) => s.servers);
  const serverOfProject = useStore((s) => s.serverOfProject);
  const projectsLoaded = useStore((s) => s.projectsLoaded);
  const selectedProjectId = useStore((s) => s.selectedProjectId);
  const addProject = useStore((s) => s.addProject);
  const [selection, setSelection] = useState<Section>(
    selectedProjectId ? groups[2].sections[0] : groups[0].sections[0],
  );
  const [serverId, setServerId] = useState(
    (selectedProjectId && serverOfProject[selectedProjectId]) || LOCAL_SERVER_ID,
  );
  const server = servers.find((item) => item.id === serverId) ?? servers[0];
  const [projectId, setProjectId] = useState(selectedProjectId);
  const [addingProject, setAddingProject] = useState(false);
  const project = projects.find((item) => item.id === projectId) ?? projects[0];
  const projectScope = selection.id.startsWith("project-");
  const serverScope = selection.id.startsWith("server-");
  const group = projectScope ? groups[2] : serverScope ? groups[1] : groups[0];

  const heading = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!useStore.getState().sidebarOverlay) heading.current?.focus({ preventScroll: true });
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (overlayOpen || document.querySelector("[data-popover-layer]")) return;
    if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
      onClose();
    }
  }

  async function handleAddProject() {
    setAddingProject(true);
    try {
      await addProject();
      setProjectId(useStore.getState().selectedProjectId);
    } finally {
      setAddingProject(false);
    }
  }

  return (
    <div className="absolute inset-0 z-10 flex bg-canvas" onKeyDown={handleKeyDown}>
      <SidebarFrame
        label="Settings sidebar"
        expanded={expanded}
        overlay={!pinned}
        titleBar={
          <>
            {!pinned && (
              <IconButton
                icon={PanelLeft}
                label={expanded ? "Hide settings sidebar" : "Show settings sidebar"}
                expanded={expanded}
                onClick={toggle}
              />
            )}
            <IconButton icon={ArrowLeft} label="Back to workspace" onClick={onClose} />
            {expanded && <span className="mx-1 flex-1 truncate font-medium text-fg">Settings</span>}
          </>
        }
      >
        <nav
          aria-label="Settings"
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-3"
        >
          {groups.map((item) => (
            <SidebarSection
              key={item.scope}
              id={`settings.${item.scope}`}
              title={item.name}
              destination={item === group ? selection.id : undefined}
              count={item.sections.length}
            >
              {item.sections.map((section) => {
                const { id, label, icon: Icon } = section;
                return (
                  <SidebarItem
                    key={id}
                    label={label}
                    title={`${item.name}: ${label}`}
                    active={selection.id === id}
                    onOpen={() => {
                      setSelection(section);
                      if (overlayOpen) {
                        dismiss();
                        heading.current?.focus({ preventScroll: true });
                      }
                      content.current?.scrollTo({ top: 0 });
                    }}
                  >
                    <Icon size={16} aria-hidden="true" />
                  </SidebarItem>
                );
              })}
            </SidebarSection>
          ))}
        </nav>
      </SidebarFrame>

      <main
        aria-labelledby="settings-heading"
        className="flex min-w-0 flex-1 flex-col [--sidebar-controls:4rem]"
      >
        <PaneBar>
          <PaneTitle>
            <h1
              ref={heading}
              id="settings-heading"
              aria-describedby="settings-scope-label"
              tabIndex={-1}
              className="flex min-w-0 outline-none"
            >
              <PaneHeading>{selection.label}</PaneHeading>
            </h1>
            <span id="settings-scope-label" className="shrink-0 text-fg-muted">
              {group.name}
            </span>
          </PaneTitle>
          <PaneActions>
            {serverScope && server && servers.length > 1 && (
              <Select
                label="Server"
                className="w-56"
                value={server.id}
                options={servers.map((item) => ({
                  label: item.name,
                  title: item.address ?? "This computer",
                  value: item.id,
                }))}
                onChange={setServerId}
              />
            )}
            {projectScope && project && (
              <Select
                label="Project"
                className="w-56"
                value={project.id}
                options={projects.map((item) => ({
                  label: item.name,
                  title: item.localPath,
                  value: item.id,
                }))}
                onChange={setProjectId}
              />
            )}
          </PaneActions>
        </PaneBar>
        <div ref={content} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-180 flex-col gap-5 px-4 py-5">
            {projectScope && !project ? (
              <div className="card flex flex-col items-start gap-3 p-4">
                <p role="status" className="text-sm text-fg-muted">
                  {projectsLoaded
                    ? "Add a Git repository to configure project settings."
                    : "Loading projects…"}
                </p>
                {projectsLoaded && (
                  <button
                    type="button"
                    className="btn-primary h-8 disabled:opacity-40"
                    disabled={addingProject}
                    onClick={() => void handleAddProject()}
                  >
                    <Plus size={16} aria-hidden="true" />
                    {addingProject ? "Adding project…" : "Add project"}
                  </button>
                )}
              </div>
            ) : selection.id === "app-appearance" ? (
              <AppearanceSettings />
            ) : selection.id === "app-servers" ? (
              <ServersSettings />
            ) : !projectScope && !server ? null : selection.id === "server-general" ? (
              <ServerSettings key={server.id} server={server} />
            ) : selection.id === "server-agents" ? (
              <AgentSettings key={server.id} serverId={server.id} />
            ) : selection.id === "project-general" ? (
              project && <ProjectSettings key={project.id} project={project} />
            ) : projectScope ? (
              project && (
                <IntegrationSettings
                  key={JSON.stringify([selection.id, project.id])}
                  provider={selection.provider}
                  serverId={serverOfProject[project.id] ?? LOCAL_SERVER_ID}
                  projectId={project.id}
                />
              )
            ) : (
              <IntegrationSettings
                key={JSON.stringify([selection.id, server.id])}
                provider={selection.provider}
                serverId={server.id}
                projectId={null}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
