/**
 * The contract between a client (the desktop app's main process) and a server.
 *
 * A server runs agents, PTYs and git for the projects on its machine. Clients reach it over
 * a local socket or, from another machine, over TLS-PSK, speaking JSON-RPC 2.0
 * (`@agentforge/protocol`). Both ends check method names and argument shapes against this
 * file. The renderer never talks to a server directly: see `ipc.ts`.
 */

import type {
  AgentType,
  FileArtifact,
  FileArtifactContent,
  Subagent,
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
  ProjectThread,
  PromptAttachment,
  PromptOptions,
  Task,
  TaskStatus,
  Thread,
  ThreadChatState,
  ThreadMode,
  ThreadPanel,
} from "./types.ts";

// ─── Events (server → client) ─────────────────────────────────────────────────

export type ServerEvent =
  | { type: "delegations-updated"; parentId: string }
  | { type: "thread-updated"; thread: Thread }
  /** The system chat started (or was deleted: null). Later changes arrive as thread-updated. */
  | { type: "system-updated"; thread: Thread | null }
  /** The full live (non-archived) thread list. Sent when threads appear or disappear. */
  | { type: "threads-sync"; threads: ProjectThread[]; archivedThreads: ProjectThread[] }
  /** Every task of one thread, in board order. */
  | { type: "tasks-updated"; threadId: string; tasks: Task[] }
  | { type: "artifact-updated"; artifact: FileArtifact }
  | { type: "doc-updated"; doc: ProjectDocSummary }
  | { type: "initiative-activity-updated"; coordinatorId: string }
  | { type: "chat-updated"; threadId: string; state: ThreadChatState }
  | { type: "diff-updated"; threadId: string; diff: DiffResult }
  | { type: "notification"; notification: NotificationPayload }
  | { type: "projects-updated"; projects: Project[] }
  | { type: "branches-updated"; projectId: string }
  | { type: "devices-updated"; devices: PairedDevice[] }
  /** The server was renamed or its remote access changed. */
  | { type: "server-updated"; info: ServerInfo }
  /** The system chat asks the local server's window to show something. */
  | { type: "navigate"; target: UiTarget };

/** A place in the app's UI. */
export type UiTarget =
  | { page: "home" }
  | { page: "project"; projectId: string }
  | { page: "thread"; threadId: string; panel?: ThreadPanel }
  | { page: "initiative"; projectId: string; coordinatorId: string; assignmentId?: string }
  | { page: "doc"; projectId: string; docId: string }
  /** The new-thread form, filled in for the user to review and send. */
  | { page: "new-thread"; projectId?: string; prompt?: string; planMode?: boolean }
  | { page: "archive" }
  | { page: "settings" };

// ─── Method surface (client → server) ──────────────────────────────────────────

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

/** Starts the system chat: an agent that works across projects from Home. */
export interface StartSystemChatInput extends PromptOptions {
  prompt: string;
  agentType: AgentType;
  customCommand?: string;
}

export interface MoveToWorktreeOptions {
  /** Defaults to HEAD in the project's checkout. */
  startPoint?: string;
  /** Defaults to true. */
  carryChanges?: boolean;
}

/** What a server says about itself. */
export interface ServerInfo {
  /** Random, created with the data directory and stable for its life. */
  id: string;
  name: string;
  version: string;
  platform: string;
  /** The machine's network name: a starting point for the address in a pairing link. */
  hostname: string;
  /** The server's home directory: where a directory browser starts. */
  homeDir: string;
  /** Where it accepts paired devices; null when remote access is off. */
  remoteAccess: RemoteAccess | null;
}

export interface RemoteAccess {
  host: string;
  port: number;
}

export interface PairedDevice {
  /** Issued when the device paired; a new pairing issues a new one. */
  id: string;
  name: string;
  pairedAt: number;
  lastSeenAt: number | null;
  connected: boolean;
}

export interface PairingInvite {
  /** `agentforge://pair?...`: a one-time credential, valid until `expiresAt`. */
  link: string;
  expiresAt: number;
}

export interface DirectoryEntry {
  name: string;
  path: string;
  isGitRepo: boolean;
}

export interface DirectoryListing {
  path: string;
  /** null at the filesystem root. */
  parent: string | null;
  isGitRepo: boolean;
  /** Subdirectories only; hidden ones are left out. */
  entries: DirectoryEntry[];
}

export interface ServerMethods {
  "fleet.grant": (source: string, name: string) => { deviceId: string; secret: string };
  "fleet.connect": (peer: unknown) => void;
  "fleet.disconnect": (id: string, direction: "incoming" | "outgoing") => void;
  "fleet.peers": () => string[];
  "fleet.worker": (input: unknown, source?: string) => unknown;
  "agents.antigravity.path": () => string | null;
  "agents.claude.path": () => string | null;
  "agents.config": (
    projectId: string,
    agentType: AgentType,
    customCommand?: string,
  ) => AgentConfigOption[] | null;
  /** Stores a file on the server so a prompt can attach it. */
  "attachments.upload": (name: string, data: Uint8Array) => PromptAttachment;
  "initiatives.handoffs": (coordinatorId: string, recipientId?: string) => InitiativeActivity[];
  "initiatives.acknowledgeHandoff": (activityId: number) => void;
  "initiatives.activity": (coordinatorId: string, before?: number) => InitiativeActivityPage;
  "devices.list": () => PairedDevice[];
  /** A one-time pairing link. `host` is how the new device will reach this server. */
  "devices.invite": (host: string) => PairingInvite;
  /** Forget a device and drop its connections. */
  "devices.revoke": (id: string) => void;
  "artifacts.list": (projectId: string) => FileArtifact[];
  "artifacts.read": (projectId: string, id: string, revision?: number) => FileArtifactContent;
  "artifacts.publish": (threadId: string, path: string) => FileArtifact;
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
  /** A directory's subdirectories, for picking a project on a server with no OS dialog. */
  "fs.listDirectory": (path?: string) => DirectoryListing;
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

  /** Register the git repo containing `path`. Rejects if it is not one or already added. */
  /** Local folder picker. Initialization requires a separate user confirmation. */
  "projects.prepare": (path: string, initialize: boolean) => boolean;
  "projects.add": (path: string) => Project;
  "projects.list": () => Project[];
  /** Stop its agents and forget the project and its threads. Worktrees are removed. */
  "projects.remove": (id: string) => void;
  "projects.update": (id: string, data: { name?: string; baseBranch?: string }) => Project;

  "remote.listBranches": (projectId: string) => { branches: GitBranchInfo[]; hasCommits: boolean };
  /** Fast-forward the project's base branch from origin. */
  "remote.pull": (projectId: string) => void;

  "server.info": () => ServerInfo;
  /** Turn remote access on (or move it), or off with null. Persists across restarts. */
  "server.setRemoteAccess": (access: RemoteAccess | null) => ServerInfo;
  "server.rename": (name: string) => ServerInfo;

  "shell.create": (projectId: string) => { id: string; cwd: string };

  /** The live system chat, if one was started. */
  "system.thread": () => Thread | null;
  /** Start the system chat. Rejects while one is live; delete it to start over. */
  "system.start": (input: StartSystemChatInput) => Thread;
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
  "threads.create": (input: CreateThreadInput) => ProjectThread;
  "threads.createShell": (id: string) => { id: string; cwd: string };
  /** Stop the agent, remove the worktree and forget the thread. */
  "threads.delete": (id: string) => void;
  "threads.deleteComment": (id: string, commentId: string) => void;
  /** Leave plan mode so the agent may edit. Plan-mode threads only. */
  "threads.exitPlanMode": (id: string) => Thread;
  "threads.getChat": (id: string) => ThreadChatState;
  "threads.getDiff": (id: string) => DiffResult;
  "threads.interrupt": (id: string) => void;
  "threads.delegations": (id: string) => Subagent[];
  "threads.list": () => ProjectThread[];
  "threads.listArchived": () => ProjectThread[];
  "threads.listComments": (id: string) => DiffComment[];
  "threads.markRead": (id: string) => void;
  "threads.config": (id: string) => AgentConfigOption[] | null;
  /**
   * Move a local thread into its own worktree, carrying uncommitted changes along and
   * keeping the conversation.
   */
  "threads.moveToWorktree": (id: string, options?: MoveToWorktreeOptions) => Thread;
  /** Pin, settle, snooze or mark unread. New activity ends a settle or a snooze. */
  "threads.organize": (id: string, change: ThreadOrganizing) => Thread;
  /**
   * Continue a thread in another project on this server. Its code stays behind: a worktree
   * thread gets a new worktree there, and keeps its old branch here.
   */
  "threads.moveToProject": (id: string, projectId: string) => Thread;
  /** Have the thread's agent write a title from the conversation. */
  "threads.regenerateTitle": (id: string) => Thread;
  "threads.rebase": (id: string) => { success: boolean; conflicted: boolean; resolving: boolean };
  "threads.rename": (id: string, title: string) => Thread;
  "threads.restart": (id: string) => void;
  /** Send a prompt. Queued if a turn is running. */
  "threads.send": (id: string, text: string, clientId?: string, options?: PromptOptions) => void;
  "threads.setBaseBranch": (id: string, baseBranch: string) => Thread;
  "threads.submitReview": (id: string) => { ok: boolean; message: string };
  "threads.unarchive": (id: string) => Thread;
}

export type ThreadOrganizing =
  | { pinned: boolean }
  | { settled: boolean }
  | { snoozedUntil: number | null }
  | { unread: true };

export type IntegrationProvider = "github" | "linear";
export type GitHubIssueState = "open" | "closed" | "all";

export type ServerMethod = keyof ServerMethods;

export type ServerArgs<M extends ServerMethod> = Parameters<ServerMethods[M]>;
/** Resolved result for a method; handlers may be sync or async. */
export type ServerResult<M extends ServerMethod> = Awaited<ReturnType<ServerMethods[M]>>;

export type ServerHandlers = {
  [M in ServerMethod]: (...args: ServerArgs<M>) => ServerResult<M> | Promise<ServerResult<M>>;
};

/** Every method name, for validating what a client sends before dispatching it. */
export const SERVER_METHOD_NAMES: readonly ServerMethod[] = [
  "fleet.grant",
  "fleet.connect",
  "fleet.disconnect",
  "fleet.peers",
  "fleet.worker",
  "agents.antigravity.path",
  "agents.claude.path",
  "agents.config",
  "attachments.upload",
  "devices.invite",
  "devices.list",
  "devices.revoke",
  "initiatives.activity",
  "initiatives.handoffs",
  "initiatives.acknowledgeHandoff",
  "artifacts.list",
  "artifacts.read",
  "artifacts.publish",
  "docs.create",
  "docs.history",
  "docs.list",
  "docs.read",
  "docs.update",
  "fs.listDirectory",
  "integrations.codex.status",
  "integrations.deleteConfig",
  "integrations.disconnectAccount",
  "integrations.getConfig",
  "integrations.github.listIssues",
  "integrations.linear.listIssues",
  "integrations.linear.listTeams",
  "integrations.saveConfig",
  "projects.prepare",
  "projects.add",
  "projects.list",
  "projects.remove",
  "projects.update",
  "remote.listBranches",
  "remote.pull",
  "server.info",
  "server.rename",
  "server.setRemoteAccess",
  "shell.create",
  "shell.kill",
  "system.start",
  "system.thread",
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
  "threads.delegations",
  "threads.list",
  "threads.listArchived",
  "threads.listComments",
  "threads.markRead",
  "threads.config",
  "threads.moveToWorktree",
  "threads.organize",
  "threads.moveToProject",
  "threads.regenerateTitle",
  "threads.rebase",
  "threads.rename",
  "threads.restart",
  "threads.send",
  "threads.setBaseBranch",
  "threads.submitReview",
  "threads.unarchive",
] as const;
