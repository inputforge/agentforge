import { create } from "zustand";

import { threadIsResting } from "@agentforge/common/attention";
import { LOCAL_SERVER_ID, type ServerEntry } from "@agentforge/common/ipc";
import type { PairedDevice, ServerInfo, ThreadOrganizing, UiTarget } from "@agentforge/common/rpc";
import { api, setServerResolver } from "../lib/api";
import {
  applyTheme,
  loadAppearancePreference,
  resolveScheme,
  saveAppearancePreference,
} from "../theme";
import type { Appearance, Scheme, ThemeId } from "../theme";
import type {
  AppNotification,
  PromptAttachment,
  ArtifactReference,
  FileArtifact,
  DiffResult,
  DocContent,
  ProjectDocSummary,
  GitBranchInfo,
  Project,
  ProjectThread,
  Task,
  TaskStatus,
  Thread,
  ThreadChatState,
} from "../types";
import { isProjectThread } from "../types";
import {
  closePanel,
  loadThreadLayout,
  movePanel,
  resizeDock,
  toggleMetadata,
  saveThreadLayout,
  showPanel,
} from "./threadLayout";
import type { Dock, ThreadLayout, ThreadPanel } from "./threadLayout";
import {
  COMPACT_WINDOW,
  isPinned,
  loadSidebarLayout,
  saveSidebarLayout,
  setPin,
} from "./sidebarLayout";
import type { Sidebar, SidebarLayout, SidebarSize } from "./sidebarLayout";

const SELECTED_PROJECT_KEY = "agentforge.selectedProjectId";

export interface MessageDraft {
  text: string;
  attachments: PromptAttachment[];
}

export interface DocDraft extends DocContent {
  projectId: string;
  revision: number;
}

/** Last-selected project, per viewer. Storage can be unavailable; that just means "All". */
function loadSelectedProjectId(): string | null {
  try {
    return localStorage.getItem(SELECTED_PROJECT_KEY);
  } catch {
    return null;
  }
}

function saveSelectedProjectId(id: string | null): void {
  try {
    if (id === null) {
      localStorage.removeItem(SELECTED_PROJECT_KEY);
    } else {
      localStorage.setItem(SELECTED_PROJECT_KEY, id);
    }
  } catch {
    // Remembering the selection is a convenience; losing it is harmless.
  }
}

/** Initial values for the new-thread page. */
export interface NewThreadPreset {
  projectId?: string;
  prompt?: string;
  planMode?: boolean;
}

interface ServerThreads {
  threads: ProjectThread[];
  archived: ProjectThread[];
}

/** Every server's items in one list, in server order: local first, then as paired. */
function flatten<T>(servers: ServerEntry[], byServer: Record<string, T[]>): T[] {
  return servers.flatMap((server) => byServer[server.id] ?? []);
}

function flattenThreads(servers: ServerEntry[], byServer: Record<string, ServerThreads>) {
  return {
    archivedThreads: servers.flatMap((server) => byServer[server.id]?.archived ?? []),
    threads: servers.flatMap((server) => byServer[server.id]?.threads ?? []),
  };
}

function serverOf(byServer: Record<string, Project[]>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [serverId, projects] of Object.entries(byServer)) {
    for (const project of projects) {
      map[project.id] = serverId;
    }
  }
  return map;
}

/** A removed project takes its active page with it. A remembered id can
 * legitimately be absent until all servers have reported their initial lists. */
function reconcileSelection(state: AppState, owners: Record<string, string>) {
  const id = state.selectedProjectId;
  const form = state.newThreadPreset?.projectId;
  if (id && state.serverOfProject[id] && !owners[id]) {
    saveSelectedProjectId(null);
    return {
      selectedProjectId: null,
      sidebarOverlay: null,
      activeThreadId: null,
      activeOutput: null,
      newThreadPreset: null,
    };
  }
  return form && state.serverOfProject[form] && !owners[form] ? { newThreadPreset: null } : {};
}

function groupTasks(tasks: Task[]): Record<string, Task[]> {
  const byThread: Record<string, Task[]> = {};
  for (const task of tasks) {
    (byThread[task.threadId] ??= []).push(task);
  }
  return byThread;
}

interface AppState {
  /** Every server the app knows, with its connection status. */
  servers: ServerEntry[];
  /** Each server's projects, as it last reported them. */
  projectsByServer: Record<string, Project[]>;
  /** Which server each project lives on: how calls about it are routed. */
  serverOfProject: Record<string, string>;
  threadsByServer: Record<string, ServerThreads>;
  /** What each server said about itself, once asked (settings) or told (events). */
  serverInfo: Partial<Record<string, ServerInfo>>;
  /** Each server's paired devices, once listed. */
  devicesByServer: Partial<Record<string, PairedDevice[]>>;
  /** Every server's projects, flattened in server order. */
  projects: Project[];
  /** Whether `projects` has been loaded once — distinguishes "none yet" from "none at all". */
  projectsLoaded: boolean;
  /** Whether the first load of `threads` has finished, successfully or not. */
  threadsLoaded: boolean;
  /** The sidebar selection. `null` is Home. */
  selectedProjectId: string | null;
  branchesByProject: Record<string, GitBranchInfo[]>;
  hasCommits: Record<string, boolean>;
  /** In-memory only. Following a child or result must not discard the parent's draft. */
  messageDrafts: Partial<Record<string, MessageDraft>>;
  setMessageDraft: (id: string, draft: MessageDraft) => void;
  docDrafts: Partial<Record<string, DocDraft>>;
  /** Each project's documents, newest first; absent until first listed. */
  docsByProject: Record<string, ProjectDocSummary[]>;
  filesByProject: Record<string, FileArtifact[]>;
  outputErrors: Record<string, string>;
  delegationVersions: Record<string, number>;
  /** A saved file or document, optionally pinned to a particular result revision. */
  activeOutput:
    | (Pick<ArtifactReference, "id" | "kind"> & { revision?: number; returnThreadId?: string })
    | null;

  /** Every server's live project threads, flattened. */
  threads: ProjectThread[];
  archivedThreads: ProjectThread[];
  /** The local server's system chat, once started. Never in `threads`. */
  systemThread: Thread | null;
  initiativeActivityVersions: Record<string, number>;
  /** Tasks per thread, in board order. */
  tasksByThread: Record<string, Task[]>;
  chats: Record<string, ThreadChatState>;
  diffs: Record<string, DiffResult>;
  notifications: AppNotification[];

  /** The thread filling the content pane; null shows the selection's overview. */
  activeThreadId: string | null;
  /** Coordinator selected in each project's overview. */
  dashboardCoordinators: Record<string, { threadId: string; assignmentId?: string }>;
  /** Which side panels the thread view shows, and in which split. Shared by all threads. */
  threadLayout: ThreadLayout;
  sidebarLayout: SidebarLayout;
  sidebarOverlay: Sidebar | null;
  setSidebarSize: (size: SidebarSize) => void;
  setSidebarPin: (side: Sidebar, pinned: boolean) => void;
  toggleNavigation: () => void;
  dismissSidebar: () => void;
  newThreadPreset: NewThreadPreset | null;
  isSettingsOpen: boolean;
  isArchiveOpen: boolean;
  /** The add-project dialog, for when the project could go on more than one server. */
  isAddProjectOpen: boolean;
  /** The project whose repo the shell overlay runs in; null when closed. */
  shellProjectId: string | null;
  theme: ThemeId;
  appearance: Appearance;
  /** `appearance` resolved against the OS: what is on screen. */
  scheme: Scheme;

  fetchAll: () => Promise<void>;
  /** Loads one server's projects, threads and tasks, after it (re)connects. */
  fetchServer: (serverId: string) => Promise<void>;
  setServers: (servers: ServerEntry[]) => void;
  setProjects: (serverId: string, projects: Project[], refresh?: boolean) => void;
  setServerInfo: (serverId: string, info: ServerInfo) => void;
  setDevices: (serverId: string, devices: PairedDevice[]) => void;
  selectProject: (id: string | null) => void;
  /**
   * Starts adding a project: straight to the OS folder picker when the local server is the
   * only one, otherwise the dialog that also chooses the server.
   */
  addProject: () => Promise<void>;
  /** Register the repo at `path` on `serverId` and select it. */
  addProjectAt: (serverId: string, path: string) => Promise<void>;
  closeAddProject: () => void;
  removeProject: (id: string) => Promise<void>;
  fetchBranches: (projectId: string) => Promise<void>;
  setDocDraft: (id: string, draft: DocDraft | null) => void;
  fetchOutputs: (projectId: string) => Promise<void>;
  upsertFile: (file: FileArtifact) => void;
  refreshDelegations: (parentId: string) => void;
  openOutput: (
    output: Pick<ArtifactReference, "projectId" | "id" | "kind"> & { revision?: number },
    returnThreadId?: string,
  ) => void;
  selectOutputRevision: (revision?: number) => void;
  /** Keeps the newest revision of a document another view or an agent saved. */
  upsertDoc: (doc: ProjectDocSummary) => void;
  openDoc: (projectId: string, docId: string) => void;
  /** Creates an untitled document in `projectId` and opens it for editing. */
  createDoc: (projectId: string) => Promise<void>;

  setThreads: (
    serverId: string,
    threads: ProjectThread[],
    archivedThreads: ProjectThread[],
  ) => void;
  /** `serverId` defaults to the server of the thread's project. */
  upsertThread: (thread: Thread, serverId?: string) => void;
  setSystemThread: (thread: Thread | null) => void;
  /** Show Home, where the system chat is. */
  openSystemChat: () => void;
  refreshInitiativeActivity: (coordinatorId: string) => void;
  setThreadTasks: (threadId: string, tasks: Task[]) => void;
  setChat: (threadId: string, state: ThreadChatState) => void;
  setDiff: (threadId: string, diff: DiffResult) => void;

  /** Open a thread, bringing `panel` forward in its split when given. */
  openThread: (threadId: string, panel?: ThreadPanel) => void;
  closeThread: () => void;
  /** Show a project's overview with an initiative (and one of its assignments) in focus. */
  openInitiative: (projectId: string, coordinatorId: string, assignmentId?: string) => void;
  selectDashboardCoordinator: (projectId: string, threadId: string, assignmentId?: string) => void;
  showPanel: (panel: ThreadPanel) => void;
  closePanel: (panel: ThreadPanel) => void;
  movePanel: (panel: ThreadPanel, to: Dock) => void;
  resizeDock: (dock: Dock, size: number) => void;
  toggleMetadata: () => void;
  openNewThread: (preset?: NewThreadPreset) => void;
  closeNewThread: () => void;
  openSettings: () => void;
  closeSettings: () => void;
  archiveThread: (threadId: string) => Promise<void>;
  organizeThread: (threadId: string, change: ThreadOrganizing) => Promise<void>;
  regenerateTitle: (threadId: string) => Promise<void>;
  moveThreadToProject: (threadId: string, projectId: string) => Promise<void>;
  unarchiveThread: (threadId: string) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;
  openArchive: () => void;
  /** Show a place the system chat asked for. */
  navigate: (target: UiTarget) => void;
  closeArchive: () => void;
  openShell: (projectId: string) => void;
  closeShell: () => void;

  /** Optimistic board move. Moving into progress drives the thread's agent (backend). */
  moveTask: (taskId: string, status: TaskStatus) => Promise<void>;

  addNotification: (n: Omit<AppNotification, "id" | "timestamp">) => void;
  dismissNotification: (id: string) => void;

  setTheme: (theme: ThemeId) => void;
  setAppearance: (appearance: Appearance) => void;
  /** Re-resolves `system` after the OS switched between light and dark. */
  syncSystemScheme: () => void;
}

let notifCounter = 0;
function mergeOutputs<T extends { id: string; revision: number; updatedAt: number }>(
  current: T[],
  incoming: T[],
): T[] {
  const byId = new Map(current.map((doc) => [doc.id, doc]));
  for (const doc of incoming) {
    const existing = byId.get(doc.id);
    if (!existing || doc.revision > existing.revision) {
      byId.set(doc.id, doc);
    }
  }
  return [...byId.values()].toSorted(
    (a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
  );
}

/** Per-project request ids, so a slow branch listing never overwrites a newer one. */
const branchFetchIds: Record<string, number> = {};

const initialAppearance = loadAppearancePreference();

function panelOverlay(state: AppState, dock?: Dock): Sidebar | null {
  return dock === "right" && !isPinned(state.sidebarLayout, "right") ? "right" : null;
}

export const useStore = create<AppState>((set, get) => {
  const fail = (prefix: string) => (error: unknown) =>
    get().addNotification({ message: `${prefix}: ${(error as Error).message}`, type: "error" });

  const updateAppearance = (theme: ThemeId, appearance: Appearance) => {
    const scheme = resolveScheme(appearance);
    applyTheme(theme, scheme);
    saveAppearancePreference({ appearance, theme });
    set({ appearance, scheme, theme });
  };

  return {
    activeOutput: null,
    filesByProject: {},
    outputErrors: {},
    delegationVersions: {},
    activeThreadId: null,
    appearance: initialAppearance.appearance,
    archivedThreads: [],
    isAddProjectOpen: false,
    initiativeActivityVersions: {},
    branchesByProject: {},
    hasCommits: {},
    chats: {},
    dashboardCoordinators: {},
    diffs: {},
    docDrafts: {},
    messageDrafts: {},
    setMessageDraft: (id, draft) =>
      set((s) => {
        const messageDrafts = { ...s.messageDrafts };
        if (draft.text || draft.attachments.length) messageDrafts[id] = draft;
        else delete messageDrafts[id];
        return { messageDrafts };
      }),
    docsByProject: {},
    threadLayout: loadThreadLayout(),
    sidebarLayout: loadSidebarLayout(
      window.matchMedia(COMPACT_WINDOW).matches ? "compact" : "wide",
    ),
    sidebarOverlay: null,
    setSidebarSize: (size) =>
      set((s) =>
        s.sidebarLayout.size === size
          ? s
          : {
              sidebarLayout: { ...s.sidebarLayout, size },
              sidebarOverlay: null,
            },
      ),
    setSidebarPin: (side, pinned) =>
      set((s) => ({
        sidebarLayout: setPin(s.sidebarLayout, side, pinned),
        sidebarOverlay: null,
      })),
    toggleNavigation: () =>
      set((s) => {
        if (!isPinned(s.sidebarLayout, "navigation")) {
          return { sidebarOverlay: s.sidebarOverlay === "navigation" ? null : "navigation" };
        }
        return {
          sidebarOverlay: null,
          sidebarLayout: { ...s.sidebarLayout, navigationOpen: !s.sidebarLayout.navigationOpen },
        };
      }),
    dismissSidebar: () => set({ sidebarOverlay: null }),
    isArchiveOpen: false,
    isSettingsOpen: false,
    newThreadPreset: null,
    notifications: [],
    projects: [],
    projectsByServer: {},
    projectsLoaded: false,
    scheme: resolveScheme(initialAppearance.appearance),
    selectedProjectId: loadSelectedProjectId(),
    devicesByServer: {},
    serverInfo: {},
    serverOfProject: {},
    servers: [],
    shellProjectId: null,
    systemThread: null,
    tasksByThread: {},
    theme: initialAppearance.theme,
    threads: [],
    threadsByServer: {},
    threadsLoaded: false,

    fetchAll: async () => {
      try {
        get().setServers(await api.servers.list());
      } catch (error) {
        fail("Failed to list servers")(error);
      }
      // setServers fetched the connected ones; only waiting on them is left.
      await Promise.all(pendingFetches.values());
      const { selectedProjectId, serverOfProject, selectProject } = get();
      if (selectedProjectId && !serverOfProject[selectedProjectId]) selectProject(null);
      set({ projectsLoaded: true, threadsLoaded: true });
    },

    fetchServer: async (serverId) => {
      const name = get().servers.find((server) => server.id === serverId)?.name ?? "a server";
      try {
        const [projects, threads, archived, tasks] = await Promise.all([
          api.projects.list(serverId),
          api.threads.list(serverId),
          api.threads.listArchived(serverId),
          api.tasks.list(serverId),
        ]);
        get().setProjects(serverId, projects, true);
        get().setThreads(serverId, threads, archived);
        if (serverId === LOCAL_SERVER_ID) {
          get().setSystemThread(await api.system.thread());
        }
        set((s) => ({ tasksByThread: { ...s.tasksByThread, ...groupTasks(tasks) } }));
      } catch (error) {
        fail(`Failed to load ${name}`)(error);
      }
    },

    setServers: (servers) => {
      const previous = new Map(get().servers.map((server) => [server.id, server]));
      const kept = new Set(servers.map((server) => server.id));
      set((s) => {
        // A removed server takes its projects and threads with it.
        const projectsByServer = Object.fromEntries(
          Object.entries(s.projectsByServer).filter(([id]) => kept.has(id)),
        );
        const threadsByServer = Object.fromEntries(
          Object.entries(s.threadsByServer).filter(([id]) => kept.has(id)),
        );
        const owners = serverOf(projectsByServer);
        return {
          ...reconcileSelection(s, owners),
          projects: flatten(servers, projectsByServer),
          projectsByServer,
          serverOfProject: owners,
          servers,
          threadsByServer,
          ...flattenThreads(servers, threadsByServer),
        };
      });
      // A server that just came (back) up may have changed while it was out of reach.
      for (const server of servers) {
        if (server.status === "connected" && previous.get(server.id)?.status !== "connected") {
          const fetch = get()
            .fetchServer(server.id)
            .finally(() => pendingFetches.delete(server.id));
          pendingFetches.set(server.id, fetch);
        }
      }
    },

    setServerInfo: (serverId, info) =>
      set((s) => ({ serverInfo: { ...s.serverInfo, [serverId]: info } })),

    setDevices: (serverId, devices) =>
      set((s) => ({ devicesByServer: { ...s.devicesByServer, [serverId]: devices } })),

    setProjects: (serverId, serverProjects, refresh = false) => {
      const previous = get();
      const byServer = { ...previous.projectsByServer, [serverId]: serverProjects };
      const projects = flatten(previous.servers, byServer);
      const owners = serverOf(byServer);
      set({
        ...reconcileSelection(previous, owners),
        docDrafts: Object.fromEntries(
          Object.entries(get().docDrafts).filter(([, draft]) =>
            projects.some((project) => project.id === draft?.projectId),
          ),
        ),
        projects,
        projectsByServer: byServer,
        projectsLoaded: true,
        serverOfProject: owners,
      });
      // Hydrate summaries independently of which sidebar sections happen to
      // be mounted. Reconnecting can have missed changes to existing projects.
      for (const project of serverProjects) {
        if (refresh || !previous.serverOfProject[project.id]) {
          void previous.fetchBranches(project.id);
          void previous.fetchOutputs(project.id);
        }
      }
    },

    setDocDraft: (id, draft) =>
      set((state) => {
        const docDrafts = { ...state.docDrafts };
        if (draft) docDrafts[id] = draft;
        else delete docDrafts[id];
        return { docDrafts };
      }),

    refreshDelegations: (parentId) =>
      set((s) => ({
        delegationVersions: {
          ...s.delegationVersions,
          [parentId]: (s.delegationVersions[parentId] ?? 0) + 1,
        },
      })),

    upsertFile: (file) =>
      set((s) => ({
        filesByProject: {
          ...s.filesByProject,
          [file.projectId]: mergeOutputs(s.filesByProject[file.projectId] ?? [], [file]),
        },
      })),

    fetchOutputs: async (projectId) => {
      try {
        const [docs, files] = await Promise.all([
          api.docs.list(projectId),
          api.artifacts.list(projectId),
        ]);
        set((s) => ({
          outputErrors: { ...s.outputErrors, [projectId]: "" },
          filesByProject: {
            ...s.filesByProject,
            [projectId]: mergeOutputs(s.filesByProject[projectId] ?? [], files),
          },
          docsByProject: {
            ...s.docsByProject,
            [projectId]: mergeOutputs(s.docsByProject[projectId] ?? [], docs),
          },
        }));
      } catch (error) {
        set((s) => ({
          outputErrors: { ...s.outputErrors, [projectId]: (error as Error).message },
        }));
      }
    },

    upsertDoc: (doc) =>
      set((s) => ({
        docsByProject: {
          ...s.docsByProject,
          [doc.projectId]: mergeOutputs(s.docsByProject[doc.projectId] ?? [], [doc]),
        },
      })),

    openDoc: (projectId, id) => get().openOutput({ projectId, id, kind: "document" }),

    openOutput: ({ projectId, id, kind, revision }, returnThreadId) => {
      saveSelectedProjectId(projectId);
      set({
        activeOutput: { id, kind, revision, returnThreadId },
        sidebarOverlay: null,
        activeThreadId: null,
        isSettingsOpen: false,
        newThreadPreset: null,
        selectedProjectId: projectId,
      });
    },

    selectOutputRevision: (revision) =>
      set((s) =>
        s.activeOutput && s.activeOutput.revision !== revision
          ? { activeOutput: { ...s.activeOutput, revision } }
          : s,
      ),

    createDoc: async (projectId) => {
      try {
        const doc = await api.docs.create(projectId, { markdown: "", title: "Untitled" });
        get().upsertDoc(doc);
        get().setDocDraft(doc.id, doc);
        get().openDoc(projectId, doc.id);
      } catch (error) {
        fail("Create document failed")(error);
      }
    },

    // Choosing an overview leaves whatever thread, document or form was filling the pane.
    selectProject: (id) => {
      saveSelectedProjectId(id);
      set({
        activeOutput: null,
        activeThreadId: null,
        isSettingsOpen: false,
        newThreadPreset: null,
        selectedProjectId: id,
        sidebarOverlay: null,
      });
    },

    addProject: async () => {
      const { servers } = get();
      if (servers.length > 1 || servers[0]?.id !== LOCAL_SERVER_ID) {
        set({ isAddProjectOpen: true, sidebarOverlay: null });
        return;
      }
      try {
        const path = await api.dialogs.pickDirectory();
        if (path !== null) {
          await get().addProjectAt(LOCAL_SERVER_ID, path);
        }
      } catch (error) {
        fail("Add project failed")(error);
      }
    },

    addProjectAt: async (serverId, path) => {
      try {
        const project = await api.projects.add(serverId, path);
        // projects-updated carries the canonical list; this covers the reply landing first.
        const current = get().projectsByServer[serverId] ?? [];
        if (!current.some((p) => p.id === project.id)) {
          get().setProjects(serverId, [...current, project]);
        }
        set({ isAddProjectOpen: false });
        get().selectProject(project.id);
      } catch (error) {
        fail("Add project failed")(error);
      }
    },

    closeAddProject: () => set({ isAddProjectOpen: false }),

    removeProject: async (id) => {
      const { shellProjectId, activeThreadId, threads } = get();
      if (shellProjectId === id) {
        get().closeShell();
      }
      if (threads.find((t) => t.id === activeThreadId)?.projectId === id) {
        get().closeThread();
      }
      const serverId = get().serverOfProject[id];
      try {
        await api.projects.remove(id);
        set((s) => {
          const current = s.threadsByServer[serverId];
          if (!current) {
            return s;
          }
          const threadsByServer = {
            ...s.threadsByServer,
            [serverId]: {
              ...current,
              archived: current.archived.filter((t) => t.projectId !== id),
            },
          };
          return { threadsByServer, ...flattenThreads(s.servers, threadsByServer) };
        });
      } catch (error) {
        fail("Remove project failed")(error);
      }
    },

    fetchBranches: async (projectId) => {
      const id = (branchFetchIds[projectId] = (branchFetchIds[projectId] ?? 0) + 1);
      try {
        const { branches, hasCommits } = await api.remote.listBranches(projectId);
        if (id === branchFetchIds[projectId]) {
          set((s) => ({
            branchesByProject: { ...s.branchesByProject, [projectId]: branches },
            hasCommits: { ...s.hasCommits, [projectId]: hasCommits },
          }));
        }
      } catch {
        // A stale branch list is cosmetic; the next refs change refetches it.
      }
    },

    setThreads: (serverId, serverThreads, archived) =>
      set((s) => {
        const threadsByServer = {
          ...s.threadsByServer,
          [serverId]: { archived, threads: serverThreads },
        };
        const flat = flattenThreads(s.servers, threadsByServer);
        const live = new Set(flat.threads.map((t) => t.id));
        const tasksByThread = Object.fromEntries(
          Object.entries(s.tasksByThread).filter(([threadId]) => live.has(threadId)),
        );
        const retained = new Set([
          ...live,
          ...flat.archivedThreads.map((t) => t.id),
          s.systemThread?.id,
        ]);
        const messageDrafts = Object.fromEntries(
          Object.entries(s.messageDrafts).filter(([id]) => retained.has(id)),
        );
        const closeThread = s.activeThreadId !== null && !live.has(s.activeThreadId);
        return {
          activeThreadId: closeThread ? null : s.activeThreadId,
          sidebarOverlay: closeThread && s.sidebarOverlay === "right" ? null : s.sidebarOverlay,
          messageDrafts,
          tasksByThread,
          threadsByServer,
          ...flat,
        };
      }),

    upsertThread: (thread, serverId) =>
      set((s) => {
        if (!isProjectThread(thread)) {
          return (serverId ?? LOCAL_SERVER_ID) === LOCAL_SERVER_ID ? { systemThread: thread } : s;
        }
        const owner = serverId ?? s.serverOfProject[thread.projectId];
        if (owner === undefined) {
          return s;
        }
        const current = s.threadsByServer[owner] ?? { archived: [], threads: [] };
        let threads: ProjectThread[];
        if (thread.archivedAt !== null) {
          threads = current.threads.filter((t) => t.id !== thread.id);
        } else if (current.threads.some((t) => t.id === thread.id)) {
          threads = current.threads.map((t) => (t.id === thread.id ? thread : t));
        } else {
          threads = [thread, ...current.threads];
        }
        const threadsByServer = { ...s.threadsByServer, [owner]: { ...current, threads } };
        return { threadsByServer, ...flattenThreads(s.servers, threadsByServer) };
      }),

    setSystemThread: (systemThread) => set({ systemThread }),

    openSystemChat: () => get().selectProject(null),

    setThreadTasks: (threadId, tasks) =>
      set((s) => ({ tasksByThread: { ...s.tasksByThread, [threadId]: tasks } })),

    refreshInitiativeActivity: (coordinatorId) =>
      set((s) => ({
        initiativeActivityVersions: {
          ...s.initiativeActivityVersions,
          [coordinatorId]: (s.initiativeActivityVersions[coordinatorId] ?? 0) + 1,
        },
      })),

    setChat: (threadId, state) =>
      set((s) => {
        // Updates stream quickly and ordering is not guaranteed; never go backwards.
        const current = s.chats[threadId];
        if (current && current.updatedAt > state.updatedAt) {
          return s;
        }
        return { chats: { ...s.chats, [threadId]: state } };
      }),

    setDiff: (threadId, diff) => set((s) => ({ diffs: { ...s.diffs, [threadId]: diff } })),

    openThread: (threadId, panel) => {
      // The system chat lives on Home, not in the thread view.
      if (threadId === get().systemThread?.id) {
        get().openSystemChat();
        return;
      }
      const thread = get().threads.find((t) => t.id === threadId);
      if (!thread) return;
      saveSelectedProjectId(thread.projectId);
      set((s) => ({
        selectedProjectId: thread.projectId,
        activeOutput: null,
        activeThreadId: threadId,
        threadLayout: panel ? showPanel(s.threadLayout, panel) : s.threadLayout,
        sidebarOverlay: panelOverlay(s, panel && s.threadLayout.dockOf[panel]),
        isSettingsOpen: false,
        newThreadPreset: null,
      }));
      if (thread.unread) {
        void api.threads.markRead(threadId).catch(() => {
          /* the badge simply stays until the next open */
        });
      }
    },

    closeThread: () => set({ activeThreadId: null, sidebarOverlay: null }),

    selectDashboardCoordinator: (projectId, threadId, assignmentId) =>
      set((s) => ({
        dashboardCoordinators: {
          ...s.dashboardCoordinators,
          [projectId]: { threadId, assignmentId },
        },
      })),

    openInitiative: (projectId, coordinatorId, assignmentId) => {
      get().selectDashboardCoordinator(projectId, coordinatorId, assignmentId);
      get().selectProject(projectId);
    },

    showPanel: (panel) =>
      set((s) => ({
        threadLayout: showPanel(s.threadLayout, panel),
        sidebarOverlay: panelOverlay(s, s.threadLayout.dockOf[panel]),
      })),
    closePanel: (panel) => set((s) => ({ threadLayout: closePanel(s.threadLayout, panel) })),
    movePanel: (panel, to) =>
      set((s) => ({
        threadLayout: movePanel(s.threadLayout, panel, to),
        sidebarOverlay: panelOverlay(s, to),
      })),
    resizeDock: (dock, size) =>
      set((s) => ({ threadLayout: resizeDock(s.threadLayout, dock, size) })),
    toggleMetadata: () => set((s) => ({ threadLayout: toggleMetadata(s.threadLayout) })),

    openNewThread: (preset = {}) => {
      const current = get().newThreadPreset;
      if (
        current &&
        current.projectId === preset.projectId &&
        current.prompt === preset.prompt &&
        current.planMode === preset.planMode
      ) {
        get().dismissSidebar();
        return;
      }
      set({ newThreadPreset: preset, sidebarOverlay: null });
    },

    closeNewThread: () => {
      const { activeThreadId, newThreadPreset, openThread } = get();
      if (!newThreadPreset) {
        return;
      }
      if (activeThreadId !== null) {
        openThread(activeThreadId);
      } else {
        set({ newThreadPreset: null, sidebarOverlay: null });
      }
    },

    openSettings: () =>
      set((s) => ({
        isSettingsOpen: true,
        sidebarOverlay: isPinned(s.sidebarLayout, "navigation") ? null : "navigation",
      })),

    closeSettings: () => set({ isSettingsOpen: false, sidebarOverlay: null }),

    archiveThread: async (threadId) => {
      if (get().activeThreadId === threadId) {
        get().closeThread();
      }
      try {
        await api.threads.archive(threadId);
      } catch (error) {
        fail("Archive failed")(error);
      }
    },

    organizeThread: async (threadId, change) => {
      try {
        const thread = await api.threads.organize(threadId, change);
        get().upsertThread(thread);
        if (threadIsResting(thread) && !("pinned" in change) && get().activeThreadId === threadId) {
          get().closeThread();
        }
      } catch (error) {
        fail("Update failed")(error);
      }
    },

    regenerateTitle: async (threadId) => {
      get().addNotification({ message: "Writing a new title…", type: "info" });
      try {
        get().upsertThread(await api.threads.regenerateTitle(threadId));
      } catch (error) {
        fail("Couldn’t write a title")(error);
      }
    },

    moveThreadToProject: async (threadId, projectId) => {
      try {
        get().upsertThread(await api.threads.moveToProject(threadId, projectId));
        if (get().activeThreadId === threadId) get().openThread(threadId);
        get().setDiff(threadId, await api.threads.getDiff(threadId));
      } catch (error) {
        fail("Move failed")(error);
      }
    },

    unarchiveThread: async (threadId) => {
      try {
        const serverId =
          get().serverOfProject[
            get().archivedThreads.find((t) => t.id === threadId)?.projectId ?? ""
          ];
        await api.threads.unarchive(threadId);
        const tasks = serverId ? await api.tasks.list(serverId) : [];
        get().setThreadTasks(
          threadId,
          tasks.filter((t) => t.threadId === threadId),
        );
      } catch (error) {
        fail("Restore failed")(error);
      }
    },

    deleteThread: async (threadId) => {
      if (get().activeThreadId === threadId) {
        get().closeThread();
      }
      try {
        await api.threads.delete(threadId);
      } catch (error) {
        fail("Delete failed")(error);
      }
    },

    openArchive: () => {
      set({ isArchiveOpen: true, sidebarOverlay: null });
    },

    closeArchive: () => set({ isArchiveOpen: false }),

    navigate: (target) => {
      const state = get();
      if (target.page === "archive") {
        state.openArchive();
        return;
      }
      if (target.page === "settings") {
        state.openSettings();
        return;
      }
      // A page shows beneath the archive and shell overlays; clear them so it is seen.
      set({ isArchiveOpen: false, shellProjectId: null });
      switch (target.page) {
        case "home":
          state.openSystemChat();
          break;
        case "project":
          state.selectProject(target.projectId);
          break;
        case "thread":
          state.openThread(target.threadId, target.panel);
          break;
        case "initiative":
          state.openInitiative(target.projectId, target.coordinatorId, target.assignmentId);
          break;
        case "doc":
          state.openDoc(target.projectId, target.docId);
          break;
        case "new-thread": {
          const { page: _page, ...preset } = target;
          state.openNewThread(preset);
          break;
        }
      }
    },

    openShell: (projectId) => set({ shellProjectId: projectId, sidebarOverlay: null }),

    closeShell: () => set({ shellProjectId: null }),

    moveTask: async (taskId, status) => {
      const { tasksByThread } = get();
      const task = Object.values(tasksByThread)
        .flat()
        .find((t) => t.id === taskId);
      if (!task || task.status === status) {
        return;
      }
      const patch = (next: Task) =>
        set((s) => ({
          tasksByThread: {
            ...s.tasksByThread,
            [next.threadId]: (s.tasksByThread[next.threadId] ?? []).map((t) =>
              t.id === next.id ? next : t,
            ),
          },
        }));
      patch({ ...task, status });
      try {
        patch(await api.tasks.move(taskId, status));
      } catch (error) {
        patch(task);
        fail("Move failed")(error);
      }
    },

    addNotification: (n) => {
      const id = `notif-${(notifCounter += 1)}`;
      const notif: AppNotification = { ...n, id, timestamp: Date.now() };
      set((s) => ({ notifications: [notif, ...s.notifications].slice(0, 20) }));
      if (n.type === "info" || n.type === "agent-done") {
        setTimeout(() => get().dismissNotification(id), 5000);
      }
    },

    dismissNotification: (id) =>
      set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) })),

    setTheme: (theme) => updateAppearance(theme, get().appearance),
    setAppearance: (appearance) => updateAppearance(get().theme, appearance),
    syncSystemScheme: () => {
      const { appearance, theme } = get();
      if (appearance === "system") updateAppearance(theme, appearance);
    },
  };
});

/** In-flight server loads, so `fetchAll` can wait for the first round. */
const pendingFetches = new Map<string, Promise<void>>();

function requireServer(serverId: string | undefined, what: string): string {
  if (serverId === undefined) {
    throw new Error(`Unknown ${what}; its server may have been removed.`);
  }
  return serverId;
}

setServerResolver({
  project: (projectId) => requireServer(useStore.getState().serverOfProject[projectId], "project"),
  task: (taskId) => {
    const state = useStore.getState();
    const task = Object.values(state.tasksByThread)
      .flat()
      .find((t) => t.id === taskId);
    return requireServer(
      task && state.serverOfProject[findThread(state, task.threadId)?.projectId ?? ""],
      "task",
    );
  },
  thread: (threadId) => {
    const state = useStore.getState();
    if (threadId === state.systemThread?.id) {
      return LOCAL_SERVER_ID;
    }
    return requireServer(
      state.serverOfProject[findThread(state, threadId)?.projectId ?? ""],
      "thread",
    );
  },
});

function findThread(state: AppState, threadId: string): ProjectThread | undefined {
  return (
    state.threads.find((t) => t.id === threadId) ??
    state.archivedThreads.find((t) => t.id === threadId)
  );
}

/** The selected project, or null on Home. */
export const selectSelectedProject = (s: AppState): Project | null =>
  s.selectedProjectId === null
    ? null
    : (s.projects.find((p) => p.id === s.selectedProjectId) ?? null);

export const selectActiveThread = (s: AppState): ProjectThread | null =>
  s.activeThreadId === null ? null : (s.threads.find((t) => t.id === s.activeThreadId) ?? null);

// Persist the split layout. Dragging a divider fires many updates; write once it settles.
let layoutSaveTimer: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((state, previous) => {
  if (
    state.sidebarLayout.pins !== previous.sidebarLayout.pins ||
    state.sidebarLayout.navigationOpen !== previous.sidebarLayout.navigationOpen
  ) {
    saveSidebarLayout(state.sidebarLayout);
  }
  if (state.threadLayout !== previous.threadLayout) {
    clearTimeout(layoutSaveTimer);
    if (state.threadLayout.size === previous.threadLayout.size)
      saveThreadLayout(state.threadLayout);
    else layoutSaveTimer = setTimeout(() => saveThreadLayout(state.threadLayout), 300);
  }
});
