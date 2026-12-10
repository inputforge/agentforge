import { create } from "zustand";

import { api } from "../lib/api";
import {
  applyTheme,
  loadAppearancePreference,
  resolveScheme,
  saveAppearancePreference,
} from "../theme";
import type { Appearance, Scheme, ThemeId } from "../theme";
import type {
  AppNotification,
  DiffResult,
  DocContent,
  ProjectDocSummary,
  GitBranchInfo,
  Project,
  Task,
  TaskStatus,
  Thread,
  ThreadChatState,
} from "../types";
import {
  closePanel,
  loadThreadLayout,
  movePanel,
  resizeDock,
  toggleMetadata,
  saveThreadLayout,
  showPanel,
  togglePanel,
} from "./threadLayout";
import type { Dock, ThreadLayout, ThreadPanel } from "./threadLayout";

const SELECTED_PROJECT_KEY = "agentforge.selectedProjectId";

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

function groupTasks(tasks: Task[]): Record<string, Task[]> {
  const byThread: Record<string, Task[]> = {};
  for (const task of tasks) {
    (byThread[task.threadId] ??= []).push(task);
  }
  return byThread;
}

interface AppState {
  projects: Project[];
  /** Whether `projects` has been loaded once — distinguishes "none yet" from "none at all". */
  projectsLoaded: boolean;
  /** Whether the first load of `threads` has finished, successfully or not. */
  threadsLoaded: boolean;
  /** The sidebar selection. `null` is Home. */
  selectedProjectId: string | null;
  branchesByProject: Record<string, GitBranchInfo[]>;
  docDrafts: Partial<Record<string, DocDraft>>;
  /** Each project's documents, newest first; absent until first listed. */
  docsByProject: Record<string, ProjectDocSummary[]>;
  /** The document filling the content pane, in the selected project. */
  activeDocId: string | null;

  threads: Thread[];
  archivedThreads: Thread[];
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
  newThreadPreset: NewThreadPreset | null;
  isSettingsOpen: boolean;
  isArchiveOpen: boolean;
  /** The project whose repo the shell overlay runs in; null when closed. */
  shellProjectId: string | null;
  theme: ThemeId;
  appearance: Appearance;
  /** `appearance` resolved against the OS: what is on screen. */
  scheme: Scheme;

  fetchAll: () => Promise<void>;
  fetchProjects: () => Promise<void>;
  setProjects: (projects: Project[]) => void;
  selectProject: (id: string | null) => void;
  /** Folder picker → register the repo → select it. No-op if the picker is cancelled. */
  addProject: () => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  fetchBranches: (projectId: string) => Promise<void>;
  setDocDraft: (id: string, draft: DocDraft | null) => void;
  fetchDocs: (projectId: string) => Promise<void>;
  /** Keeps the newest revision of a document another view or an agent saved. */
  upsertDoc: (doc: ProjectDocSummary) => void;
  openDoc: (projectId: string, docId: string) => void;
  /** Creates an untitled document in `projectId` and opens it for editing. */
  createDoc: (projectId: string) => Promise<void>;

  setThreads: (threads: Thread[], archivedThreads: Thread[]) => void;
  upsertThread: (thread: Thread) => void;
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
  togglePanel: (panel: ThreadPanel) => void;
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
  unarchiveThread: (threadId: string) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;
  openArchive: () => void;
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
function mergeDocs(
  current: ProjectDocSummary[],
  incoming: ProjectDocSummary[],
): ProjectDocSummary[] {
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
    activeDocId: null,
    activeThreadId: null,
    appearance: initialAppearance.appearance,
    archivedThreads: [],
    initiativeActivityVersions: {},
    branchesByProject: {},
    chats: {},
    dashboardCoordinators: {},
    diffs: {},
    docDrafts: {},
    docsByProject: {},
    threadLayout: loadThreadLayout(),
    isArchiveOpen: false,
    isSettingsOpen: false,
    newThreadPreset: null,
    notifications: [],
    projects: [],
    projectsLoaded: false,
    scheme: resolveScheme(initialAppearance.appearance),
    selectedProjectId: loadSelectedProjectId(),
    shellProjectId: null,
    tasksByThread: {},
    theme: initialAppearance.theme,
    threads: [],
    threadsLoaded: false,

    fetchAll: async () => {
      await get().fetchProjects();
      try {
        const [threads, archivedThreads, tasks] = await Promise.all([
          api.threads.list(),
          api.threads.listArchived(),
          api.tasks.list(),
        ]);
        set({ archivedThreads, tasksByThread: groupTasks(tasks), threads });
      } catch (error) {
        fail("Failed to load threads")(error);
      } finally {
        set({ threadsLoaded: true });
      }
    },

    fetchProjects: async () => {
      try {
        get().setProjects(await api.projects.list());
      } catch (error) {
        fail("Failed to load projects")(error);
      }
    },

    setProjects: (projects) => {
      const { selectedProjectId, branchesByProject, fetchBranches } = get();
      // A remembered or just-removed selection that no longer exists falls back to "All".
      const stillSelected =
        selectedProjectId !== null && projects.some((p) => p.id === selectedProjectId);
      if (!stillSelected && selectedProjectId !== null) {
        saveSelectedProjectId(null);
      }
      set({
        docDrafts: Object.fromEntries(
          Object.entries(get().docDrafts).filter(([, draft]) =>
            projects.some((project) => project.id === draft?.projectId),
          ),
        ),
        projects,
        projectsLoaded: true,
        selectedProjectId: stillSelected ? selectedProjectId : null,
      });
      for (const project of projects) {
        if (!branchesByProject[project.id]) {
          void fetchBranches(project.id);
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

    fetchDocs: async (projectId) => {
      try {
        const docs = await api.docs.list(projectId);
        set((s) => ({
          docsByProject: {
            ...s.docsByProject,
            [projectId]: mergeDocs(s.docsByProject[projectId] ?? [], docs),
          },
        }));
      } catch (error) {
        fail("Failed to load documents")(error);
      }
    },

    upsertDoc: (doc) =>
      set((s) => ({
        docsByProject: {
          ...s.docsByProject,
          [doc.projectId]: mergeDocs(s.docsByProject[doc.projectId] ?? [], [doc]),
        },
      })),

    openDoc: (projectId, docId) => {
      saveSelectedProjectId(projectId);
      set({
        activeDocId: docId,
        activeThreadId: null,
        isSettingsOpen: false,
        newThreadPreset: null,
        selectedProjectId: projectId,
      });
    },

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
        activeDocId: null,
        activeThreadId: null,
        isSettingsOpen: false,
        newThreadPreset: null,
        selectedProjectId: id,
      });
    },

    addProject: async () => {
      try {
        const path = await api.projects.pickDirectory();
        if (path === null) {
          return;
        }
        const project = await api.projects.add(path);
        // projects-updated carries the canonical list; this covers the reply landing first.
        set((s) => ({
          projects: s.projects.some((p) => p.id === project.id)
            ? s.projects
            : [...s.projects, project],
        }));
        get().selectProject(project.id);
        void get().fetchBranches(project.id);
      } catch (error) {
        fail("Add project failed")(error);
      }
    },

    removeProject: async (id) => {
      const { shellProjectId, activeThreadId, threads } = get();
      if (shellProjectId === id) {
        get().closeShell();
      }
      if (threads.find((t) => t.id === activeThreadId)?.projectId === id) {
        get().closeThread();
      }
      try {
        await api.projects.remove(id);
        set((s) => ({ archivedThreads: s.archivedThreads.filter((t) => t.projectId !== id) }));
      } catch (error) {
        fail("Remove project failed")(error);
      }
    },

    fetchBranches: async (projectId) => {
      const id = (branchFetchIds[projectId] = (branchFetchIds[projectId] ?? 0) + 1);
      try {
        const { branches } = await api.remote.listBranches(projectId);
        if (id === branchFetchIds[projectId]) {
          set((s) => ({ branchesByProject: { ...s.branchesByProject, [projectId]: branches } }));
        }
      } catch {
        // A stale branch list is cosmetic; the next refs change refetches it.
      }
    },

    setThreads: (threads, archivedThreads) =>
      set((s) => {
        const live = new Set(threads.map((t) => t.id));
        const tasksByThread = Object.fromEntries(
          Object.entries(s.tasksByThread).filter(([threadId]) => live.has(threadId)),
        );
        const closeThread = s.activeThreadId !== null && !live.has(s.activeThreadId);
        return {
          activeThreadId: closeThread ? null : s.activeThreadId,
          archivedThreads,
          tasksByThread,
          threads,
        };
      }),

    upsertThread: (thread) =>
      set((s) => {
        if (thread.archivedAt !== null) {
          return { threads: s.threads.filter((t) => t.id !== thread.id) };
        }
        const exists = s.threads.some((t) => t.id === thread.id);
        return {
          threads: exists
            ? s.threads.map((t) => (t.id === thread.id ? thread : t))
            : [thread, ...s.threads],
        };
      }),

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
      set((s) => ({
        activeDocId: null,
        activeThreadId: threadId,
        threadLayout: panel ? showPanel(s.threadLayout, panel) : s.threadLayout,
        isSettingsOpen: false,
        newThreadPreset: null,
      }));
      const thread = get().threads.find((t) => t.id === threadId);
      if (thread?.unread) {
        void api.threads.markRead(threadId).catch(() => {
          /* the badge simply stays until the next open */
        });
      }
    },

    closeThread: () => set({ activeThreadId: null }),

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

    togglePanel: (panel) => set((s) => ({ threadLayout: togglePanel(s.threadLayout, panel) })),
    showPanel: (panel) => set((s) => ({ threadLayout: showPanel(s.threadLayout, panel) })),
    closePanel: (panel) => set((s) => ({ threadLayout: closePanel(s.threadLayout, panel) })),
    movePanel: (panel, to) => set((s) => ({ threadLayout: movePanel(s.threadLayout, panel, to) })),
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
        return;
      }
      set({ activeDocId: null, newThreadPreset: preset });
    },

    closeNewThread: () => {
      const { activeThreadId, newThreadPreset, openThread } = get();
      if (!newThreadPreset) {
        return;
      }
      if (activeThreadId !== null) {
        openThread(activeThreadId);
      } else {
        set({ newThreadPreset: null });
      }
    },

    openSettings: () => set({ isSettingsOpen: true }),

    closeSettings: () => set({ isSettingsOpen: false }),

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

    unarchiveThread: async (threadId) => {
      try {
        await api.threads.unarchive(threadId);
        const tasks = await api.tasks.list();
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
      set({ isArchiveOpen: true });
    },

    closeArchive: () => set({ isArchiveOpen: false }),

    openShell: (projectId) => set({ shellProjectId: projectId }),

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

/** The selected project, or null on Home. */
export const selectSelectedProject = (s: AppState): Project | null =>
  s.selectedProjectId === null
    ? null
    : (s.projects.find((p) => p.id === s.selectedProjectId) ?? null);

export const selectActiveThread = (s: AppState): Thread | null =>
  s.activeThreadId === null ? null : (s.threads.find((t) => t.id === s.activeThreadId) ?? null);

// Persist the split layout. Dragging a divider fires many updates; write once it settles.
let layoutSaveTimer: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((state, previous) => {
  if (state.threadLayout !== previous.threadLayout) {
    clearTimeout(layoutSaveTimer);
    layoutSaveTimer = setTimeout(() => saveThreadLayout(state.threadLayout), 300);
  }
});
