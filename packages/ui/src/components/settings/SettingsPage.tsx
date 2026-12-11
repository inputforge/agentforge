import { SiGithub, SiLinear } from "@icons-pack/react-simple-icons";
import { clsx } from "clsx";
import { ArrowLeft, Bot, FolderGit2, Network, Palette, Plus, Server } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { LOCAL_SERVER_ID } from "@agentforge/common/ipc";
import { useStore } from "../../store";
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
  const content = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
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
    <div
      className="absolute inset-0 z-10 flex flex-col bg-canvas sm:flex-row"
      onKeyDown={handleKeyDown}
    >
      <aside className="shrink-0 overflow-y-auto border-b border-line bg-sidebar sm:w-52 sm:border-r sm:border-b-0 lg:w-60">
        <div className="app-titlebar flex h-10 items-center border-b border-line pr-3">
          <button
            className="btn-ghost px-2"
            onClick={onClose}
            type="button"
            title="Back to workspace"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Back
          </button>
        </div>
        <nav aria-label="Settings" className="grid grid-cols-2 gap-3 py-3 sm:grid-cols-1 sm:gap-5">
          {groups.map((item) => (
            <div key={item.scope} className="min-w-0">
              <h2 className="section-label px-4 pb-2">{item.name}</h2>
              {item.sections.map((section) => {
                const { id, label, icon: Icon } = section;
                const active = selection.id === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "flex h-8 w-full items-center gap-2 px-4 text-left text-sm transition-colors",
                      active
                        ? "bg-selected text-fg-strong"
                        : "text-fg-muted hover:bg-hover hover:text-fg",
                    )}
                    onClick={() => {
                      setSelection(section);
                      content.current?.scrollTo({ top: 0 });
                    }}
                  >
                    <Icon size={16} aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      <main
        ref={content}
        aria-labelledby="settings-heading"
        className="min-h-0 min-w-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-5 sm:px-8 sm:py-8">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
            <div>
              <p id="settings-scope-label" className="section-label mb-2">
                {group.name}
              </p>
              <h1
                ref={heading}
                id="settings-heading"
                aria-describedby="settings-scope-label"
                tabIndex={-1}
                className="text-lg font-semibold text-fg-strong outline-none"
              >
                {selection.label}
              </h1>
            </div>
            {serverScope && server && servers.length > 1 && (
              <label className="flex max-w-full flex-col gap-1 text-sm text-fg-muted">
                Server
                <Select
                  className="w-56 max-w-full"
                  value={server.id}
                  options={servers.map((item) => ({
                    label: item.name,
                    title: item.address ?? "This computer",
                    value: item.id,
                  }))}
                  onChange={setServerId}
                />
              </label>
            )}
            {projectScope && project && (
              <label className="flex max-w-full flex-col gap-1 text-sm text-fg-muted">
                Project
                <Select
                  className="w-56 max-w-full"
                  value={project.id}
                  options={projects.map((item) => ({
                    label: item.name,
                    title: item.localPath,
                    value: item.id,
                  }))}
                  onChange={setProjectId}
                />
              </label>
            )}
          </div>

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
      </main>
    </div>
  );
}
