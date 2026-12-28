import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { ServerEvent, ServerHandlers, ServerMethod, UiTarget } from "@agentforge/common/rpc";
import { projectDocStmts, projectStmts, threadStmts } from "../db/index.ts";
import { failure, text } from "./mcpResults.ts";

/** What the system chat drives: the server's own methods, and the UI through its events. */
export interface SystemControl {
  handlers: ServerHandlers;
  broadcast: (event: ServerEvent) => void;
}

/**
 * Methods the system chat may not call. Pairing devices, remote access and integration
 * credentials would let text an agent reads (an issue, a README) open this server to others
 * or leak tokens; uploads, PTYs and read receipts are the UI's plumbing, of no use to an agent.
 */
type Withheld =
  | "fleet.worker"
  | "fleet.connect"
  | "fleet.disconnect"
  | "fleet.peers"
  | "fleet.grant"
  | "projects.prepare"
  | "artifacts.read"
  | "artifacts.publish"
  | "attachments.upload"
  | "devices.invite"
  | "devices.list"
  | "devices.revoke"
  | "integrations.deleteConfig"
  | "integrations.disconnectAccount"
  | "integrations.getConfig"
  | "integrations.saveConfig"
  | "server.setRemoteAccess"
  | "shell.create"
  | "shell.kill"
  | "system.start"
  | "system.thread"
  | "threads.createShell"
  | "threads.markRead";

type ControlMethod = Exclude<ServerMethod, Withheld>;

const PROMPT_OPTIONS = `{delivery?: "steer"|"queue"}`;

// A Record over every callable method: adding one to the contract fails to compile until it is
// described here or withheld above.
const METHODS: Record<ControlMethod, string> = {
  "agents.antigravity.path": "() → string|null",
  "agents.claude.path": "() → string|null",
  "agents.config":
    "(projectId, agentType: claude-code|codex|antigravity|custom, customCommand?) → config options|null",
  "artifacts.list": "(projectId) → published files",
  "docs.create": "(projectId, {title, markdown}) → doc",
  "docs.history": "(projectId, docId) → revisions",
  "docs.list": "(projectId) → doc summaries",
  "docs.read": "(projectId, docId, revision?) → doc",
  "docs.update": "(projectId, docId, revision, {title, markdown}) → doc",
  "fs.listDirectory": "(path?) → subdirectories, for finding a repo to add",
  "initiatives.acknowledgeHandoff": "(activityId: number) → void",
  "initiatives.activity": "(coordinatorId, before?: number) → activity page",
  "initiatives.handoffs": "(coordinatorId, recipientId?) → pending handoffs",
  "integrations.codex.status": "() → Codex install and sign-in status",
  "integrations.github.listIssues": "(projectId, state: open|closed|all) → issues",
  "integrations.linear.listIssues": "(projectId) → issues",
  "integrations.linear.listTeams": "() → teams",
  "projects.add": "(path to a git repo) → project",
  "projects.list": "() → projects",
  "projects.remove": "(projectId) → void. Stops its agents and forgets its threads",
  "projects.update": "(projectId, {name?, baseBranch?}) → project",
  "remote.listBranches": "(projectId) → {branches, hasCommits}",
  "remote.pull": "(projectId) → void. Fast-forwards the base branch from origin",
  "server.info": "() → server name, version and remote access",
  "server.rename": "(name) → server info",
  "tasks.create": "({threadId, title, notes?}) → task",
  "tasks.delete": "(taskId) → void",
  "tasks.importIssues":
    "(threadId, [{provider: github|linear, key, title, body, url}]) → tasks. Skips imported ones",
  "tasks.list": "() → every live thread's tasks",
  "tasks.move":
    "(taskId, status: todo|in_progress|done, position?) → task. in_progress prompts the agent",
  "tasks.update": "(taskId, {title?, notes?}) → task",
  "threads.addComment":
    "(threadId, filePath, side: additions|deletions, startLine, endLine, content) → diff comment",
  "threads.answerDecision": "(threadId, decisionId, {optionId} | {text}) → void",
  "threads.archive": "(threadId) → thread. Stops the agent, keeps its worktree",
  "threads.commit": "(threadId) → void. Commits the thread's changes",
  "threads.create": `({projectId, prompt, title?, agentType, mode: local|worktree, planMode: boolean, coordinator?: boolean, baseBranch?}) → thread. coordinator starts an initiative`,
  "threads.delete": "(threadId) → void. Removes its worktree and forgets it",
  "threads.deleteComment": "(threadId, commentId) → void",
  "threads.exitPlanMode": "(threadId) → thread",
  "threads.getChat": "(threadId) → the full conversation",
  "threads.getDiff": "(threadId) → the thread's diff",
  "threads.interrupt": "(threadId) → void. Stops the running turn",
  "threads.delegations": "(threadId) → subagents, lifetimes and results",
  "threads.list": "() → live threads",
  "threads.listArchived": "() → archived threads",
  "threads.listComments": "(threadId) → diff comments",
  "threads.config": "(threadId) → the agent's config options|null",
  "threads.moveToWorktree": "(threadId, {startPoint?, carryChanges?}) → thread",
  "threads.organize":
    "(threadId, {pinned: boolean} | {settled: boolean} | {snoozedUntil: epoch ms|null} | {unread: true}) → thread",
  "threads.moveToProject":
    "(threadId, projectId) → thread. Its code and branch stay in the old project",
  "threads.regenerateTitle": "(threadId) → thread. Its agent writes a new title",
  "threads.rebase": "(threadId) → {success, conflicted, resolving}. Onto its base branch",
  "threads.rename": "(threadId, title) → thread",
  "threads.restart": "(threadId) → void. Restarts its agent",
  "threads.send": `(threadId, text, clientId?: null, options?: ${PROMPT_OPTIONS}) → void`,
  "threads.setBaseBranch": "(threadId, baseBranch) → thread",
  "threads.submitReview": "(threadId) → {ok, message}. Sends its diff comments to the agent",
  "threads.unarchive": "(threadId) → thread",
};

// Each would end the caller's own turn or erase the conversation it is speaking in.
const NOT_ON_SELF = new Set<ControlMethod>([
  "threads.archive",
  "threads.delete",
  "threads.interrupt",
  "threads.restart",
]);

const CATALOG = Object.entries(METHODS)
  .map(([method, signature]) => `${method}${signature}`)
  .join("\n");

/** The system chat's reach over AgentForge: the methods the UI itself calls, and the UI. */
export function registerSystemControlTools(
  server: McpServer,
  selfId: string,
  { handlers, broadcast }: SystemControl,
): void {
  const methods = Object.keys(METHODS) as [ControlMethod, ...ControlMethod[]];
  server.registerTool(
    "control_agentforge",
    {
      description:
        "Call any AgentForge server method the app's UI calls: add or update projects, create, " +
        "archive, rename or restart threads, manage tasks, docs and initiatives, commit and " +
        "rebase. The UI updates live. Positional params; ids come from list_projects, " +
        `list_threads or the *.list methods. Methods:\n${CATALOG}`,
      inputSchema: z.object({
        method: z.enum(methods),
        params: z.array(z.unknown()).default([]).describe("Positional arguments, in order"),
      }),
    },
    async ({ method, params }) => {
      if (NOT_ON_SELF.has(method) && params[0] === selfId) {
        return failure(`${method} cannot target the system chat itself.`);
      }
      const handler = handlers[method] as (...args: unknown[]) => unknown;
      try {
        return text((await handler(...params)) ?? null);
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );
  registerUiTools(server, broadcast);
}

const uiTargetSchema = z.discriminatedUnion("page", [
  z.object({ page: z.literal("home") }),
  z.object({ page: z.literal("project"), projectId: z.string() }),
  z.object({
    page: z.literal("thread"),
    panel: z.enum(["subagents", "artifacts", "diff", "shell", "tasks", "initiative"]).optional(),
    threadId: z.string(),
  }),
  z.object({
    assignmentId: z.string().optional(),
    coordinatorId: z.string(),
    page: z.literal("initiative"),
    projectId: z.string(),
  }),
  z.object({ docId: z.string(), page: z.literal("doc"), projectId: z.string() }),
  z.object({
    page: z.literal("new-thread"),
    planMode: z.boolean().optional(),
    projectId: z.string().optional(),
    prompt: z.string().optional(),
  }),
  z.object({ page: z.literal("archive") }),
  z.object({ page: z.literal("settings") }),
]);

/** Why the UI could not show `target`, or null when it can. */
function missing(target: UiTarget): string | null {
  const projectId = "projectId" in target ? target.projectId : undefined;
  if (projectId !== undefined && !projectStmts.get.get(projectId)) {
    return `No project ${projectId}. Call list_projects for valid ids.`;
  }
  switch (target.page) {
    case "thread": {
      const thread = threadStmts.get(target.threadId);
      return thread && thread.archivedAt === null
        ? null
        : `No live thread ${target.threadId}. Call list_threads for valid ids.`;
    }
    case "initiative": {
      const coordinator = threadStmts.get(target.coordinatorId);
      return coordinator?.initiative && coordinator.projectId === target.projectId
        ? null
        : `${target.coordinatorId} is not a coordinator in project ${target.projectId}.`;
    }
    case "doc":
      return projectDocStmts.get(target.projectId, target.docId)
        ? null
        : `No document ${target.docId} in project ${target.projectId}.`;
    default:
      return null;
  }
}

function registerUiTools(server: McpServer, broadcast: SystemControl["broadcast"]): void {
  server.registerTool(
    "open_in_ui",
    {
      description:
        "Show something in the user's AgentForge window: home (where this chat is), a project's " +
        "overview, a thread (optionally with its subagents, artifacts, diff, shell, tasks or initiative panel), an " +
        "initiative, a project doc, the new-thread form filled in for the user to send, the " +
        "archive or settings. Use it when the user asks to see something, not unprompted.",
      inputSchema: z.object({ target: uiTargetSchema }),
    },
    ({ target }) => {
      const problem = missing(target);
      if (problem) {
        return failure(problem);
      }
      broadcast({ target, type: "navigate" });
      return text({ opened: target.page });
    },
  );
}
