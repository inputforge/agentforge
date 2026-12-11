import { BRIDGE_KEY } from "@agentforge/common/ipc";
import type {
  CreateThreadInput,
  GitHubIssueState,
  IntegrationProvider,
  IpcArgs,
  IpcMethod,
  IpcResult,
  MoveToWorktreeOptions,
} from "@agentforge/common/ipc";
import type {
  AgentType,
  DecisionAnswer,
  DocContent,
  IssueImport,
  PromptOptions,
  TaskStatus,
} from "../types";

/**
 * Every call goes through the preload bridge. Method names and their arg/result
 * types come from `IpcMethods` in `packages/common/src/ipc.ts`, so a typo or a signature
 * drift is a compile error rather than a runtime 404.
 *
 * Rejections propagate untouched: main throws, `invoke` rejects with that Error,
 * and callers read `.message` exactly as they did with the old fetch wrapper.
 */
function invoke<M extends IpcMethod>(method: M, ...args: IpcArgs<M>): Promise<IpcResult<M>> {
  return window[BRIDGE_KEY].invoke(method, ...args);
}

export const api = {
  agents: {
    claudePath: () => invoke("agents.claude.path"),
    config: (projectId: string, agentType: AgentType, customCommand?: string) =>
      invoke("agents.config", projectId, agentType, customCommand),
  },
  attachments: {
    pick: () => invoke("attachments.pick"),
  },
  docs: {
    create: (projectId: string, content: DocContent) => invoke("docs.create", projectId, content),
    history: (projectId: string, id: string) => invoke("docs.history", projectId, id),
    list: (projectId: string) => invoke("docs.list", projectId),
    read: (projectId: string, id: string, revision?: number) =>
      invoke("docs.read", projectId, id, revision),
    update: (projectId: string, id: string, revision: number, content: DocContent) =>
      invoke("docs.update", projectId, id, revision, content),
  },
  initiatives: {
    acknowledgeHandoff: (activityId: number) =>
      invoke("initiatives.acknowledgeHandoff", activityId),
    handoffs: (coordinatorId: string, recipientId?: string) =>
      invoke("initiatives.handoffs", coordinatorId, recipientId),
    activity: (coordinatorId: string, before?: number) =>
      invoke("initiatives.activity", coordinatorId, before),
  },
  integrations: {
    codex: {
      status: () => invoke("integrations.codex.status"),
    },
    deleteConfig: (provider: IntegrationProvider, projectId: string | null) =>
      invoke("integrations.deleteConfig", provider, projectId),
    disconnectAccount: (provider: IntegrationProvider) =>
      invoke("integrations.disconnectAccount", provider),
    getConfig: (provider: IntegrationProvider, projectId: string | null) =>
      invoke("integrations.getConfig", provider, projectId),
    github: {
      listIssues: (projectId: string, state: GitHubIssueState = "open") =>
        invoke("integrations.github.listIssues", projectId, state),
    },
    linear: {
      listIssues: (projectId: string) => invoke("integrations.linear.listIssues", projectId),
      listTeams: () => invoke("integrations.linear.listTeams"),
    },
    saveConfig: (
      provider: IntegrationProvider,
      data: Record<string, string>,
      projectId: string | null,
    ) => invoke("integrations.saveConfig", provider, data, projectId),
  },

  projects: {
    add: (path: string) => invoke("projects.add", path),
    list: () => invoke("projects.list"),
    pickDirectory: () => invoke("projects.pickDirectory"),
    remove: (id: string) => invoke("projects.remove", id),
    update: (id: string, data: { name?: string; baseBranch?: string }) =>
      invoke("projects.update", id, data),
  },

  remote: {
    listBranches: (projectId: string) => invoke("remote.listBranches", projectId),
    pull: (projectId: string) => invoke("remote.pull", projectId),
  },

  shell: {
    create: (projectId: string) => invoke("shell.create", projectId),
    kill: (id: string) => invoke("shell.kill", id),
  },

  tasks: {
    create: (data: { threadId: string; title: string; notes?: string }) =>
      invoke("tasks.create", data),
    delete: (id: string) => invoke("tasks.delete", id),
    importIssues: (threadId: string, issues: IssueImport[]) =>
      invoke("tasks.importIssues", threadId, issues),
    list: () => invoke("tasks.list"),
    move: (id: string, status: TaskStatus, position?: number) =>
      invoke("tasks.move", id, status, position),
    update: (id: string, data: { title?: string; notes?: string }) =>
      invoke("tasks.update", id, data),
  },

  threads: {
    addComment: (
      id: string,
      filePath: string,
      side: "additions" | "deletions",
      startLine: number,
      endLine: number,
      content: string,
    ) => invoke("threads.addComment", id, filePath, side, startLine, endLine, content),
    answerDecision: (id: string, decisionId: string, answer: DecisionAnswer) =>
      invoke("threads.answerDecision", id, decisionId, answer),
    archive: (id: string) => invoke("threads.archive", id),
    commit: (id: string) => invoke("threads.commit", id),
    create: (input: CreateThreadInput) => invoke("threads.create", input),
    createShell: (id: string) => invoke("threads.createShell", id),
    delete: (id: string) => invoke("threads.delete", id),
    deleteComment: (id: string, commentId: string) =>
      invoke("threads.deleteComment", id, commentId),
    exitPlanMode: (id: string) => invoke("threads.exitPlanMode", id),
    getChat: (id: string) => invoke("threads.getChat", id),
    getDiff: (id: string) => invoke("threads.getDiff", id),
    interrupt: (id: string) => invoke("threads.interrupt", id),
    list: () => invoke("threads.list"),
    listArchived: () => invoke("threads.listArchived"),
    listComments: (id: string) => invoke("threads.listComments", id),
    markRead: (id: string) => invoke("threads.markRead", id),
    moveToWorktree: (id: string, options?: MoveToWorktreeOptions) =>
      invoke("threads.moveToWorktree", id, options),
    rebase: (id: string) => invoke("threads.rebase", id),
    rename: (id: string, title: string) => invoke("threads.rename", id, title),
    restart: (id: string) => invoke("threads.restart", id),
    config: (id: string) => invoke("threads.config", id),
    send: (id: string, text: string, clientId?: string, options?: PromptOptions) =>
      invoke("threads.send", id, text, clientId, options),
    setBaseBranch: (id: string, baseBranch: string) =>
      invoke("threads.setBaseBranch", id, baseBranch),
    submitReview: (id: string) => invoke("threads.submitReview", id),
    unarchive: (id: string) => invoke("threads.unarchive", id),
  },
};
