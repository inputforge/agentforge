import {
  BRIDGE_KEY,
  LOCAL_SERVER_ID,
  type ClientArgs,
  type ClientMethod,
  type ClientResult,
} from "@agentforge/common/ipc";
import type {
  CreateThreadInput,
  GitHubIssueState,
  IntegrationProvider,
  MoveToWorktreeOptions,
  ThreadOrganizing,
  RemoteAccess,
  ServerArgs,
  ServerMethod,
  ServerResult,
  StartSystemChatInput,
} from "@agentforge/common/rpc";
import type {
  AgentType,
  DecisionAnswer,
  DocContent,
  IssueImport,
  PromptOptions,
  TaskStatus,
} from "../types";

/**
 * Typed calls to the servers, through main.
 *
 * Most calls name a project, thread or task, and the server is found from it: a resolver
 * the store installs maps each to the server it came from. Calls that name none of those
 * (listing, adding a project, server settings) take the server id explicitly.
 *
 * Rejections propagate untouched: callers read `.message`.
 */

export interface ServerResolver {
  project(projectId: string): string;
  thread(threadId: string): string;
  task(taskId: string): string;
}

let resolver: ServerResolver | null = null;

export function setServerResolver(next: ServerResolver): void {
  resolver = next;
}

function resolve(): ServerResolver {
  if (resolver === null) {
    throw new Error("The store has not installed a server resolver.");
  }
  return resolver;
}

const byProject = (projectId: string) => resolve().project(projectId);
const byThread = (threadId: string) => resolve().thread(threadId);
const byTask = (taskId: string) => resolve().task(taskId);

/** `server` may be a lookup, so an unknown id rejects like any other failed call. */
async function invoke<M extends ServerMethod>(
  server: string | (() => string),
  method: M,
  ...args: ServerArgs<M>
): Promise<ServerResult<M>> {
  const serverId = typeof server === "string" ? server : server();
  return window[BRIDGE_KEY].invoke(serverId, method, ...args);
}

function client<M extends ClientMethod>(
  method: M,
  ...args: ClientArgs<M>
): Promise<ClientResult<M>> {
  return window[BRIDGE_KEY].client(method, ...args);
}

/** A PTY session lives on one server; a terminal needs both to attach. */
export interface ShellSession {
  serverId: string;
  id: string;
  cwd: string;
}

export const api = {
  agents: {
    antigravityPath: (serverId: string) => invoke(serverId, "agents.antigravity.path"),
    claudePath: (serverId: string) => invoke(serverId, "agents.claude.path"),
    config: (projectId: string, agentType: AgentType, customCommand?: string) =>
      invoke(() => byProject(projectId), "agents.config", projectId, agentType, customCommand),
  },
  artifacts: {
    list: (projectId: string) => invoke(() => byProject(projectId), "artifacts.list", projectId),
    read: (projectId: string, id: string, revision: number) =>
      invoke(() => byProject(projectId), "artifacts.read", projectId, id, revision),
    publish: (threadId: string, path: string) =>
      invoke(() => byThread(threadId), "artifacts.publish", threadId, path),
    save: async (projectId: string, id: string, revision: number) =>
      client("artifacts.save", byProject(projectId), projectId, id, revision),
  },
  attachments: {
    /** Files bound for a remote server are uploaded to it by main. */
    pick: (serverId: string) => client("attachments.pick", serverId),
    pickForThread: async (threadId: string) => client("attachments.pick", byThread(threadId)),
    pickForProject: async (projectId: string) => client("attachments.pick", byProject(projectId)),
  },
  devices: {
    invite: (serverId: string, host: string) => invoke(serverId, "devices.invite", host),
    list: (serverId: string) => invoke(serverId, "devices.list"),
    revoke: (serverId: string, id: string) => invoke(serverId, "devices.revoke", id),
  },
  dialogs: {
    pickDirectory: () => client("dialogs.pickDirectory"),
  },
  docs: {
    create: (projectId: string, content: DocContent) =>
      invoke(() => byProject(projectId), "docs.create", projectId, content),
    history: (projectId: string, id: string) =>
      invoke(() => byProject(projectId), "docs.history", projectId, id),
    list: (projectId: string) => invoke(() => byProject(projectId), "docs.list", projectId),
    read: (projectId: string, id: string, revision?: number) =>
      invoke(() => byProject(projectId), "docs.read", projectId, id, revision),
    update: (projectId: string, id: string, revision: number, content: DocContent) =>
      invoke(() => byProject(projectId), "docs.update", projectId, id, revision, content),
  },
  fs: {
    listDirectory: (serverId: string, path?: string) => invoke(serverId, "fs.listDirectory", path),
  },
  initiatives: {
    acknowledgeHandoff: (coordinatorId: string, activityId: number) =>
      invoke(() => byThread(coordinatorId), "initiatives.acknowledgeHandoff", activityId),
    activity: (coordinatorId: string, before?: number) =>
      invoke(() => byThread(coordinatorId), "initiatives.activity", coordinatorId, before),
    handoffs: (coordinatorId: string, recipientId?: string) =>
      invoke(() => byThread(coordinatorId), "initiatives.handoffs", coordinatorId, recipientId),
  },
  integrations: {
    codex: {
      status: (serverId: string) => invoke(serverId, "integrations.codex.status"),
    },
    /** `projectId` null addresses the server's global scope. */
    deleteConfig: (serverId: string, provider: IntegrationProvider, projectId: string | null) =>
      invoke(serverId, "integrations.deleteConfig", provider, projectId),
    disconnectAccount: (serverId: string, provider: IntegrationProvider) =>
      invoke(serverId, "integrations.disconnectAccount", provider),
    getConfig: (serverId: string, provider: IntegrationProvider, projectId: string | null) =>
      invoke(serverId, "integrations.getConfig", provider, projectId),
    /** A project's effective settings, on whichever server it lives. */
    getProjectConfig: (provider: IntegrationProvider, projectId: string) =>
      invoke(() => byProject(projectId), "integrations.getConfig", provider, projectId),
    github: {
      listIssues: (projectId: string, state: GitHubIssueState = "open") =>
        invoke(() => byProject(projectId), "integrations.github.listIssues", projectId, state),
    },
    linear: {
      listIssues: (projectId: string) =>
        invoke(() => byProject(projectId), "integrations.linear.listIssues", projectId),
      listTeams: (serverId: string) => invoke(serverId, "integrations.linear.listTeams"),
    },
    saveConfig: (
      serverId: string,
      provider: IntegrationProvider,
      data: Record<string, string>,
      projectId: string | null,
    ) => invoke(serverId, "integrations.saveConfig", provider, data, projectId),
  },

  links: { ready: () => client("links.ready") },
  swipe: { enabled: () => client("swipe.enabled") },

  projects: {
    add: (serverId: string, path: string) => invoke(serverId, "projects.add", path),
    list: (serverId: string) => invoke(serverId, "projects.list"),
    remove: (id: string) => invoke(() => byProject(id), "projects.remove", id),
    update: (id: string, data: { name?: string; baseBranch?: string }) =>
      invoke(() => byProject(id), "projects.update", id, data),
  },

  remote: {
    listBranches: (projectId: string) =>
      invoke(() => byProject(projectId), "remote.listBranches", projectId),
    pull: (projectId: string) => invoke(() => byProject(projectId), "remote.pull", projectId),
  },

  server: {
    info: (serverId: string) => invoke(serverId, "server.info"),
    rename: (serverId: string, name: string) => invoke(serverId, "server.rename", name),
    setRemoteAccess: (serverId: string, access: RemoteAccess | null) =>
      invoke(serverId, "server.setRemoteAccess", access),
  },

  servers: {
    autoConnect: (enabled?: boolean) =>
      enabled === undefined
        ? client("servers.autoConnect")
        : client("servers.autoConnect", enabled),
    direct: (a: string, b: string, action: "status" | "connect" | "disconnect") =>
      client("servers.direct", a, b, action),
    list: () => client("servers.list"),
    pair: (link: string) => client("servers.pair", link),
    reconnect: (id: string) => client("servers.reconnect", id),
    remove: (id: string) => client("servers.remove", id),
  },

  shell: {
    create: async (projectId: string): Promise<ShellSession> => {
      const serverId = byProject(projectId);
      return { ...(await invoke(serverId, "shell.create", projectId)), serverId };
    },
    kill: (session: ShellSession) => invoke(session.serverId, "shell.kill", session.id),
  },

  /** The system chat runs on the local server only. */
  system: {
    start: (input: StartSystemChatInput) => invoke(LOCAL_SERVER_ID, "system.start", input),
    thread: () => invoke(LOCAL_SERVER_ID, "system.thread"),
  },

  tasks: {
    create: (data: { threadId: string; title: string; notes?: string }) =>
      invoke(() => byThread(data.threadId), "tasks.create", data),
    delete: (id: string) => invoke(() => byTask(id), "tasks.delete", id),
    importIssues: (threadId: string, issues: IssueImport[]) =>
      invoke(() => byThread(threadId), "tasks.importIssues", threadId, issues),
    list: (serverId: string) => invoke(serverId, "tasks.list"),
    move: (id: string, status: TaskStatus, position?: number) =>
      invoke(() => byTask(id), "tasks.move", id, status, position),
    update: (id: string, data: { title?: string; notes?: string }) =>
      invoke(() => byTask(id), "tasks.update", id, data),
  },

  threads: {
    addComment: (
      id: string,
      filePath: string,
      side: "additions" | "deletions",
      startLine: number,
      endLine: number,
      content: string,
    ) =>
      invoke(
        () => byThread(id),
        "threads.addComment",
        id,
        filePath,
        side,
        startLine,
        endLine,
        content,
      ),
    answerDecision: (id: string, decisionId: string, answer: DecisionAnswer) =>
      invoke(() => byThread(id), "threads.answerDecision", id, decisionId, answer),
    archive: (id: string) => invoke(() => byThread(id), "threads.archive", id),
    commit: (id: string) => invoke(() => byThread(id), "threads.commit", id),
    config: (id: string) => invoke(() => byThread(id), "threads.config", id),
    create: (input: CreateThreadInput) =>
      invoke(() => byProject(input.projectId), "threads.create", input),
    createShell: async (id: string): Promise<ShellSession> => {
      const serverId = byThread(id);
      return { ...(await invoke(serverId, "threads.createShell", id)), serverId };
    },
    delete: (id: string) => invoke(() => byThread(id), "threads.delete", id),
    deleteComment: (id: string, commentId: string) =>
      invoke(() => byThread(id), "threads.deleteComment", id, commentId),
    exitPlanMode: (id: string) => invoke(() => byThread(id), "threads.exitPlanMode", id),
    getChat: (id: string, viaThreadId = id) =>
      invoke(() => byThread(viaThreadId), "threads.getChat", id),
    getDiff: (id: string) => invoke(() => byThread(id), "threads.getDiff", id),
    interrupt: (id: string) => invoke(() => byThread(id), "threads.interrupt", id),
    delegations: (id: string) => invoke(() => byThread(id), "threads.delegations", id),
    list: (serverId: string) => invoke(serverId, "threads.list"),
    listArchived: (serverId: string) => invoke(serverId, "threads.listArchived"),
    listComments: (id: string) => invoke(() => byThread(id), "threads.listComments", id),
    markRead: (id: string) => invoke(() => byThread(id), "threads.markRead", id),
    moveToWorktree: (id: string, options?: MoveToWorktreeOptions) =>
      invoke(() => byThread(id), "threads.moveToWorktree", id, options),
    organize: (id: string, change: ThreadOrganizing) =>
      invoke(() => byThread(id), "threads.organize", id, change),
    moveToProject: (id: string, projectId: string) =>
      invoke(() => byThread(id), "threads.moveToProject", id, projectId),
    regenerateTitle: (id: string) => invoke(() => byThread(id), "threads.regenerateTitle", id),
    rebase: (id: string) => invoke(() => byThread(id), "threads.rebase", id),
    rename: (id: string, title: string) => invoke(() => byThread(id), "threads.rename", id, title),
    restart: (id: string) => invoke(() => byThread(id), "threads.restart", id),
    send: (id: string, text: string, clientId?: string, options?: PromptOptions) =>
      invoke(() => byThread(id), "threads.send", id, text, clientId, options),
    setBaseBranch: (id: string, baseBranch: string) =>
      invoke(() => byThread(id), "threads.setBaseBranch", id, baseBranch),
    submitReview: (id: string) => invoke(() => byThread(id), "threads.submitReview", id),
    unarchive: (id: string) => invoke(() => byThread(id), "threads.unarchive", id),
  },
};
