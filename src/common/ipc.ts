/**
 * IPC contract between Electron main (backend) and the renderer (frontend).
 *
 * Single source of truth for channel names and the method surface. Both sides
 * import from here: main registers handlers keyed by `IpcMethod`, the renderer
 * invokes them through the preload bridge.
 *
 * Replaces the former REST + WebSocket transport. There is no HTTP server.
 */

import type {
  AgentType,
  CodexStatus,
  DecisionAnswer,
  DiffComment,
  DiffResult,
  DocContent,
  DocRevision,
  GitBranchInfo,
  GitHubIssue,
  IntegrationConfig,
  InitiativeActivity,
  InitiativeActivityPage,
  IssueImport,
  LinearIssue,
  LinearTeam,
  AgentConfigOption,
  NotificationPayload,
  Project,
  ProjectDoc,
  ProjectDocSummary,
  PromptAttachment,
  PromptOptions,
  Task,
  TaskStatus,
  Thread,
  ThreadChatState,
  ThreadMode,
} from "./types.ts";

// ─── Channels ─────────────────────────────────────────────────────────────────

/** Renderer → main, request/response. Payload: [IpcMethod, unknown[]]. */
export const IPC_INVOKE = "af:invoke";
/** Main → renderer, broadcast app events. Payload: SessionEvent. */
export const IPC_EVENT = "af:event";
/** Main → renderer, PTY output. Payload: [sessionId, string]. */
export const IPC_PTY_DATA = "af:pty:data";
/** Main → renderer, PTY ended. Payload: [sessionId, exitCode]. */
export const IPC_PTY_EXIT = "af:pty:exit";
/** Renderer → main, fire-and-forget keystrokes. Payload: [sessionId, string]. */
export const IPC_PTY_WRITE = "af:pty:write";
/** Renderer → main, fire-and-forget. Payload: [sessionId, cols, rows]. */
export const IPC_PTY_RESIZE = "af:pty:resize";
/** Renderer → main, attach to a session and replay scrollback. Payload: [sessionId]. */
export const IPC_PTY_SUBSCRIBE = "af:pty:subscribe";
/** Renderer → main, detach. Payload: [sessionId]. */
export const IPC_PTY_UNSUBSCRIBE = "af:pty:unsubscribe";

/** Name the preload bridge is exposed under on `window`. */
export const BRIDGE_KEY = "agentforge";

// ─── Events (main → renderer) ─────────────────────────────────────────────────

export type SessionEvent =
  | { type: "thread-updated"; thread: Thread }
  /** The full live (non-archived) thread list. Sent when threads appear or disappear. */
  | { type: "threads-sync"; threads: Thread[]; archivedThreads: Thread[] }
  /** Every task of one thread, in board order. */
  | { type: "tasks-updated"; threadId: string; tasks: Task[] }
  | { type: "doc-updated"; doc: ProjectDocSummary }
  | { type: "initiative-activity-updated"; coordinatorId: string }
  | { type: "chat-updated"; threadId: string; state: ThreadChatState }
  | { type: "diff-updated"; threadId: string; diff: DiffResult }
  | { type: "notification"; notification: NotificationPayload }
  | { type: "projects-updated"; projects: Project[] }
  | { type: "branches-updated"; projectId: string }
  /**
   * Open a thread, asked for by the main process rather than the user.
   *
   * The only emitter is a click on an OS notification: main focuses the window, then
   * tells the renderer where to go, because routing lives in the renderer.
   */
  | { type: "focus-thread"; threadId: string };

// ─── Method surface (renderer → main) ─────────────────────────────────────────

export interface CreateThreadInput extends PromptOptions {
  projectId: string;
  /** The first prompt. Also the source of the title when `title` is empty. */
  prompt: string;
  title?: string;
  agentType: AgentType;
  customCommand?: string;
  mode: ThreadMode;
  planMode: boolean;
  /** The first prompt becomes the goal of a coordinator-led initiative. */
  coordinator?: boolean;
  /** Worktree threads: a Git ref or commit to fork from. Defaults to the project's base branch. */
  baseBranch?: string;
}

export interface MoveToWorktreeOptions {
  /** Defaults to HEAD in the project's checkout. */
  startPoint?: string;
  /** Defaults to true. */
  carryChanges?: boolean;
}

export interface IpcMethods {
  "agents.claude.path": () => string | null;
  "agents.config": (
    projectId: string,
    agentType: AgentType,
    customCommand?: string,
  ) => AgentConfigOption[] | null;
  "attachments.pick": () => PromptAttachment[];
  "initiatives.handoffs": (coordinatorId: string, recipientId?: string) => InitiativeActivity[];
  "initiatives.acknowledgeHandoff": (activityId: number) => void;
  "initiatives.activity": (coordinatorId: string, before?: number) => InitiativeActivityPage;
  "docs.create": (projectId: string, content: DocContent) => ProjectDoc;
  "docs.history": (projectId: string, id: string) => DocRevision[];
  "docs.list": (projectId: string) => ProjectDocSummary[];
  "docs.read": (projectId: string, id: string, revision?: number) => ProjectDoc;
  "docs.update": (
    projectId: string,
    id: string,
    revision: number,
    content: DocContent,
  ) => ProjectDoc;
  "integrations.codex.status": () => CodexStatus;
  /**
   * Integration methods take a `projectId`; `null` addresses the global scope, whose values
   * every project inherits unless it overrides them.
   */
  "integrations.deleteConfig": (
    provider: IntegrationProvider,
    projectId: string | null,
  ) => { ok: boolean };
  "integrations.disconnectAccount": (provider: IntegrationProvider) => { ok: boolean };
  "integrations.getConfig": (
    provider: IntegrationProvider,
    projectId: string | null,
  ) => IntegrationConfig;
  "integrations.github.listIssues": (projectId: string, state: GitHubIssueState) => GitHubIssue[];
  "integrations.linear.listIssues": (projectId: string) => LinearIssue[];
  "integrations.linear.listTeams": () => LinearTeam[];
  "integrations.saveConfig": (
    provider: IntegrationProvider,
    data: Record<string, string>,
    projectId: string | null,
  ) => { ok: boolean };

  /** Show the OS folder picker. Resolves null if the user cancels. */
  "projects.pickDirectory": () => string | null;
  /** Register the git repo containing `path`. Rejects if it is not one or already added. */
  "projects.add": (path: string) => Project;
  "projects.list": () => Project[];
  /** Stop its agents and forget the project and its threads. Worktrees are removed. */
  "projects.remove": (id: string) => void;
  "projects.update": (id: string, data: { name?: string; baseBranch?: string }) => Project;

  "remote.listBranches": (projectId: string) => { branches: GitBranchInfo[] };
  /** Fast-forward the project's base branch from origin. */
  "remote.pull": (projectId: string) => void;

  "shell.create": (projectId: string) => { id: string; cwd: string };
  "shell.kill": (id: string) => void;

  "tasks.create": (data: { threadId: string; title: string; notes?: string }) => Task;
  "tasks.delete": (id: string) => void;
  /** Import external issues into a thread as `issue` tasks. Already-imported ones are skipped. */
  "tasks.importIssues": (threadId: string, issues: IssueImport[]) => Task[];
  /** Every task of every live thread. */
  "tasks.list": () => Task[];
  /**
   * Move a task on the board. Moving to `in_progress` drives the thread's agent: it is sent
   * "work on this task", queued behind a running turn.
   */
  "tasks.move": (id: string, status: TaskStatus, position?: number) => Task;
  "tasks.update": (id: string, data: { title?: string; notes?: string }) => Task;

  "threads.addComment": (
    id: string,
    filePath: string,
    side: "additions" | "deletions",
    startLine: number,
    endLine: number,
    content: string,
  ) => DiffComment;
  /** Stop the agent and hide the thread. Its worktree is kept so it can be restored. */
  "threads.answerDecision": (id: string, decisionId: string, answer: DecisionAnswer) => void;
  "threads.archive": (id: string) => Thread;
  "threads.commit": (id: string) => void;
  "threads.create": (input: CreateThreadInput) => Thread;
  "threads.createShell": (id: string) => { id: string; cwd: string };
  /** Stop the agent, remove the worktree and forget the thread. */
  "threads.delete": (id: string) => void;
  "threads.deleteComment": (id: string, commentId: string) => void;
  /** Leave plan mode so the agent may edit. Plan-mode threads only. */
  "threads.exitPlanMode": (id: string) => Thread;
  "threads.getChat": (id: string) => ThreadChatState;
  "threads.getDiff": (id: string) => DiffResult;
  "threads.interrupt": (id: string) => void;
  "threads.list": () => Thread[];
  "threads.listArchived": () => Thread[];
  "threads.listComments": (id: string) => DiffComment[];
  "threads.markRead": (id: string) => void;
  "threads.config": (id: string) => AgentConfigOption[] | null;
  /**
   * Move a local thread into its own worktree, carrying uncommitted changes along and
   * keeping the conversation.
   */
  "threads.moveToWorktree": (id: string, options?: MoveToWorktreeOptions) => Thread;
  "threads.rebase": (id: string) => { success: boolean; conflicted: boolean; resolving: boolean };
  "threads.rename": (id: string, title: string) => Thread;
  "threads.restart": (id: string) => void;
  /** Send a prompt. Queued if a turn is running. */
  "threads.send": (id: string, text: string, clientId?: string, options?: PromptOptions) => void;
  "threads.setBaseBranch": (id: string, baseBranch: string) => Thread;
  "threads.submitReview": (id: string) => { ok: boolean; message: string };
  "threads.unarchive": (id: string) => Thread;
}

export type IntegrationProvider = "github" | "linear";
export type GitHubIssueState = "open" | "closed" | "all";

export type IpcMethod = keyof IpcMethods;

/** Args tuple for a method. */
export type IpcArgs<M extends IpcMethod> = Parameters<IpcMethods[M]>;
/** Resolved result for a method — handlers may be sync or async. */
export type IpcResult<M extends IpcMethod> = Awaited<ReturnType<IpcMethods[M]>>;

/**
 * Main-side handler map. Handlers may return a promise; the renderer always
 * awaits. Kept structurally separate from `IpcMethods` so main can be async
 * where the contract is sync.
 */
export type IpcHandlers = {
  [M in IpcMethod]: (...args: IpcArgs<M>) => IpcResult<M> | Promise<IpcResult<M>>;
};

/** Set of valid method names, for validating untrusted renderer input in main. */
export const IPC_METHOD_NAMES: readonly IpcMethod[] = [
  "agents.claude.path",
  "agents.config",
  "attachments.pick",
  "initiatives.activity",
  "initiatives.handoffs",
  "initiatives.acknowledgeHandoff",
  "docs.create",
  "docs.history",
  "docs.list",
  "docs.read",
  "docs.update",
  "integrations.codex.status",
  "integrations.deleteConfig",
  "integrations.disconnectAccount",
  "integrations.getConfig",
  "integrations.github.listIssues",
  "integrations.linear.listIssues",
  "integrations.linear.listTeams",
  "integrations.saveConfig",
  "projects.add",
  "projects.list",
  "projects.pickDirectory",
  "projects.remove",
  "projects.update",
  "remote.listBranches",
  "remote.pull",
  "shell.create",
  "shell.kill",
  "tasks.create",
  "tasks.delete",
  "tasks.importIssues",
  "tasks.list",
  "tasks.move",
  "tasks.update",
  "threads.addComment",
  "threads.answerDecision",
  "threads.archive",
  "threads.commit",
  "threads.create",
  "threads.createShell",
  "threads.delete",
  "threads.deleteComment",
  "threads.exitPlanMode",
  "threads.getChat",
  "threads.getDiff",
  "threads.interrupt",
  "threads.list",
  "threads.listArchived",
  "threads.listComments",
  "threads.markRead",
  "threads.config",
  "threads.moveToWorktree",
  "threads.rebase",
  "threads.rename",
  "threads.restart",
  "threads.send",
  "threads.setBaseBranch",
  "threads.submitReview",
  "threads.unarchive",
] as const;

// ─── Bridge surface (what preload exposes on window) ───────────────────────────

export interface AgentForgeBridge {
  invoke<M extends IpcMethod>(method: M, ...args: IpcArgs<M>): Promise<IpcResult<M>>;
  /** Subscribe to app events. Returns an unsubscribe fn. */
  onEvent(listener: (event: SessionEvent) => void): () => void;
  pty: {
    /** Attach to a session; main replays scrollback on subscribe. Returns unsubscribe. */
    subscribe(
      sessionId: string,
      onData: (data: string) => void,
      onExit: (code: number) => void,
    ): () => void;
    write(sessionId: string, data: string): void;
    resize(sessionId: string, cols: number, rows: number): void;
  };
}
