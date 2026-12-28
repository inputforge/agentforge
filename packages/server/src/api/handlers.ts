/**
 * Every method a client can call.
 *
 * Handlers throw plain `Error`s with a human-readable message; the hub returns that message
 * to the client, and the UI shows it as is. Client input is untrusted, so payloads are
 * validated here.
 */

import { randomUUID } from "node:crypto";

import { z } from "zod";

import type {
  IntegrationProvider,
  PairedDevice,
  PairingInvite,
  RemoteAccess,
  ServerHandlers,
  ServerInfo,
} from "@agentforge/common/rpc";
import type { DiffComment, IntegrationConfig, PromptAttachment } from "@agentforge/common/types";
import {
  diffCommentStmts,
  GLOBAL_SCOPE,
  integrationStmts,
  projectStmts,
  taskStmts,
  threadStmts,
  delegationStmts,
} from "../db/index.ts";
import { listDirectory } from "../lib/listDirectory.ts";
import { errorMeta, logger } from "../lib/logger.ts";
import { discoverConfig } from "../services/agentConfig.ts";
import { resolveAntigravityPath } from "../services/antigravityExecutable.ts";
import { resolveClaudePath } from "../services/claudeAcpChannel.ts";
import { codexService } from "../services/CodexService.ts";
import { diffBase } from "../services/GitWatcher.ts";
import { GitHubService } from "../services/GitHubService.ts";
import { GitWorktreeManager, prepareProjectFolder } from "../services/GitWorktreeManager.ts";
import { globalConfig } from "../services/GlobalConfigService.ts";
import {
  acknowledgeInitiativeHandoff,
  listInitiativeActivity,
  pendingInitiativeHandoffs,
} from "../services/initiativeActivity.ts";
import { LinearService } from "../services/LinearService.ts";
import { fileArtifacts } from "../services/fileArtifacts.ts";
import { projectDocs } from "../services/ProjectDocService.ts";
import { gitFor, requireProject, type ProjectService } from "../services/ProjectService.ts";
import { requireTask, taskService } from "../services/TaskService.ts";
import { requireThread, type ThreadService } from "../services/ThreadService.ts";
import { directControls } from "../services/directFleet.ts";
import { runFleetWorker } from "../services/threadTools.ts";
import { threadSessions } from "../services/ThreadSessionManager.ts";
import { killShellSession, spawnShellSession } from "./broadcast.ts";

const log = logger.child("api");

const providerSchema = z.enum(["github", "linear"]);
const issueStateSchema = z.enum(["all", "closed", "open"]);
const configDataSchema = z.record(z.string(), z.string());

// ─── Guards ───────────────────────────────────────────────────────────────────

/** `null` is the global scope; anything else must name a real project. */
function scopeOf(projectId: string | null): string {
  return projectId === null ? GLOBAL_SCOPE : requireProject(projectId).id;
}

/**
 * A project's effective settings for `provider`: its own keys over the global ones, and
 * for GitHub, owner/repo detected from origin as the last resort.
 */
function effectiveIntegration(
  provider: IntegrationProvider,
  projectId: string | null,
): IntegrationConfig {
  const global = integrationStmts.getAll(GLOBAL_SCOPE, provider);
  const local = projectId === null ? {} : integrationStmts.getAll(scopeOf(projectId), provider);
  const config: Record<string, string> = { ...global, ...local };

  if (provider === "github" && projectId !== null && (!config.owner || !config.repo)) {
    const detected = parseGitHubOwnerRepo(requireProject(projectId).repoUrl);
    if (detected) {
      config.owner ??= detected.owner;
      config.repo ??= detected.repo;
    }
  }

  return {
    ...config,
    hasPat: !!globalConfig.getPat(provider),
    overrides: Object.keys(local),
  };
}

/** The routes cast `provider` unchecked; renderer input is untrusted, so validate. */
function requireProvider(provider: IntegrationProvider): IntegrationProvider {
  const result = providerSchema.safeParse(provider);
  if (!result.success) {
    throw new Error(`provider must be one of: github, linear`);
  }
  return result.data;
}

function parseGitHubOwnerRepo(repoUrl: string): { owner: string; repo: string } | null {
  // SSH: git@github.com:owner/repo.git
  const ssh = repoUrl.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i);
  if (ssh) {
    return { owner: ssh[1], repo: ssh[2] };
  }
  // HTTPS: https://github.com/owner/repo
  try {
    const u = new URL(repoUrl);
    if (/github\.com/i.test(u.hostname)) {
      const parts = u.pathname
        .replace(/^\//, "")
        .replace(/\.git$/, "")
        .split("/");
      if (parts.length >= 2) {
        return { owner: parts[0], repo: parts[1] };
      }
    }
  } catch {}
  return null;
}

function buildReviewMessage(comments: DiffComment[]): string {
  const grouped = new Map<string, DiffComment[]>();
  for (const comment of comments) {
    const list = grouped.get(comment.filePath) ?? [];
    list.push(comment);
    grouped.set(comment.filePath, list);
  }

  const lines: string[] = ["Please address the following review comments:\n"];
  for (const [file, fileComments] of grouped) {
    lines.push(`File: ${file}`);
    for (const comment of fileComments) {
      const lineRef =
        comment.startLine === comment.endLine
          ? `Line ${comment.endLine} (${comment.side}): `
          : `Lines ${comment.startLine}-${comment.endLine} (${comment.side}): `;
      lines.push(`  ${lineRef}${comment.content}`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

/** What only the server process knows: its identity, listeners, devices and disk. */
export interface ServerControl {
  info(): ServerInfo;
  rename(name: string): ServerInfo;
  setRemoteAccess(access: RemoteAccess | null): Promise<ServerInfo>;
  listDevices(): PairedDevice[];
  inviteDevice(host: string): PairingInvite;
  revokeDevice(id: string): void;
  uploadAttachment(name: string, data: Uint8Array): Promise<PromptAttachment>;
}

export interface HandlerDeps {
  threads: ThreadService;
  projects: ProjectService;
  server: ServerControl;
}

export function createHandlers({ threads, projects, server }: HandlerDeps): ServerHandlers {
  return {
    ...directControls(server),
    "fleet.worker": (input, source) => runFleetWorker(threads, input, source),
    "agents.antigravity.path": resolveAntigravityPath,
    "agents.claude.path": resolveClaudePath,
    "agents.config": (projectId, agentType, customCommand) =>
      discoverConfig(requireProject(projectId).localPath, agentType, customCommand),
    "attachments.upload": (name, data) => server.uploadAttachment(name, data),
    "devices.invite": (host) => server.inviteDevice(host),
    "devices.list": () => server.listDevices(),
    "devices.revoke": (id) => server.revokeDevice(id),
    "fs.listDirectory": (path) => listDirectory(path),
    "initiatives.activity": listInitiativeActivity,
    "initiatives.handoffs": pendingInitiativeHandoffs,
    "initiatives.acknowledgeHandoff": (id) => acknowledgeInitiativeHandoff(id),
    "artifacts.list": fileArtifacts.list,
    "artifacts.read": fileArtifacts.read,
    "artifacts.publish": fileArtifacts.publish,
    "docs.create": (projectId, content) => projectDocs.create(projectId, content),
    "docs.history": projectDocs.history,
    "docs.list": projectDocs.list,
    "docs.read": projectDocs.read,
    "docs.update": (projectId, id, revision, content) =>
      projectDocs.update(projectId, id, revision, content),

    "integrations.codex.status": async () => {
      try {
        return await codexService.getStatus();
      } catch (error) {
        log.error("codex status probe failed", { error: (error as Error).message });
        throw new Error("Failed to check Codex status.", { cause: error });
      }
    },

    "integrations.deleteConfig": (provider, projectId) => {
      integrationStmts.deleteAll(scopeOf(projectId), requireProvider(provider));
      return { ok: true };
    },

    "integrations.disconnectAccount": (provider) => {
      globalConfig.deletePat(requireProvider(provider));
      return { ok: true };
    },

    "integrations.getConfig": (provider, projectId) =>
      effectiveIntegration(requireProvider(provider), projectId),

    "integrations.github.listIssues": async (projectId, state = "open") => {
      const pat = globalConfig.getPat("github");
      if (!pat) {
        throw new Error("GitHub not configured");
      }
      const config = effectiveIntegration("github", projectId);
      if (!config.owner || !config.repo) {
        throw new Error("GitHub owner/repo not set");
      }
      const parsedState = issueStateSchema.safeParse(state);
      if (!parsedState.success) {
        throw new Error("state must be one of: open, closed, all");
      }
      return new GitHubService(pat, config.owner, config.repo).listIssues(parsedState.data);
    },

    "integrations.linear.listIssues": async (projectId) => {
      const pat = globalConfig.getPat("linear");
      if (!pat) {
        throw new Error("Linear not configured");
      }
      const config = effectiveIntegration("linear", projectId);
      return new LinearService(pat).listIssues(config.teamId ?? undefined);
    },

    "integrations.linear.listTeams": async () => {
      const pat = globalConfig.getPat("linear");
      if (!pat) {
        throw new Error("Linear not configured");
      }
      return new LinearService(pat).listTeams();
    },

    "integrations.saveConfig": (provider, data, projectId) => {
      const p = requireProvider(provider);
      const scope = scopeOf(projectId);
      const parsed = configDataSchema.safeParse(data);
      if (!parsed.success) {
        throw new Error("config must be a map of string values");
      }

      for (const [key, value] of Object.entries(parsed.data)) {
        if (!value && !(p === "linear" && key === "teamId")) {
          continue;
        }
        if (key === "pat") {
          globalConfig.setPat(p, value);
        } else {
          integrationStmts.set(scope, p, key, value);
        }
      }
      return { ok: true };
    },

    "projects.prepare": prepareProjectFolder,
    "projects.add": (path) => projects.add(path),

    "projects.list": () => projectStmts.list.all(),

    "projects.remove": (id) => projects.remove(id),

    "projects.update": (id, data) => projects.update(id, data),

    "remote.listBranches": async (projectId) => {
      const git = gitFor(projectId);
      try {
        const branches = await git.listBranches();
        return { branches, hasCommits: branches.length > 0 || (await git.hasCommits()) };
      } catch (error) {
        log.error("failed to list branches", { projectId, ...errorMeta(error) });
        throw new Error("Failed to list branches", { cause: error });
      }
    },

    "remote.pull": async (projectId) => {
      const project = requireProject(projectId);
      await gitFor(project.id).pull(project.baseBranch);
    },

    "server.info": () => server.info(),
    "server.rename": (name) => server.rename(name),
    "server.setRemoteAccess": (access) => server.setRemoteAccess(access),

    "shell.create": (projectId) => {
      const cwd = requireProject(projectId).localPath;
      const sessionId = randomUUID();
      spawnShellSession(sessionId, cwd);
      return { cwd, id: sessionId };
    },

    "shell.kill": (id) => {
      killShellSession(id);
    },

    "system.start": (input) => threads.startSystemChat(input),
    "system.thread": () => threadStmts.system(),

    "tasks.create": (data) =>
      taskService.create(requireThread(data?.threadId).id, {
        notes: data.notes,
        source: "user",
        title: data.title,
      }),

    "tasks.delete": (id) => taskService.delete(id),

    "tasks.importIssues": (threadId, issues) =>
      taskService.importIssues(requireThread(threadId).id, issues),

    "tasks.list": () => taskStmts.list(),

    "tasks.move": (id, status, position) => {
      const before = requireTask(id);
      const task = taskService.update(id, { position, status });
      if (task.status === before.status) {
        return task;
      }
      if (task.assignee === "user") {
        if (task.status === "done") threads.userTaskDone(task);
      } else if (task.status === "in_progress") {
        threads.startTask(task);
      }
      return task;
    },

    "tasks.update": (id, data) =>
      taskService.update(id, { notes: data?.notes, title: data?.title }),

    "threads.addComment": (id, filePath, side, startLine, endLine, content) => {
      const thread = requireThread(id);
      if (!filePath || typeof endLine !== "number" || !content?.trim()) {
        throw new Error("filePath, endLine, and content are required");
      }
      const comment: DiffComment = {
        content: content.trim(),
        createdAt: Date.now(),
        endLine,
        filePath,
        id: randomUUID(),
        side: side === "deletions" ? "deletions" : "additions",
        startLine: startLine ?? endLine,
        threadId: thread.id,
      };
      diffCommentStmts.insert(comment);
      return comment;
    },

    "threads.answerDecision": (id, decisionId, answer) =>
      threads.answerDecision(id, decisionId, answer),

    "threads.archive": (id) => threads.archive(id),

    // The agent writes its own commit message; it knows what it changed and why.
    "threads.commit": (id) =>
      threads.sendAppMessage(
        id,
        "Please commit all current changes with a descriptive commit message.",
      ),

    "threads.create": (input) => threads.create(input),

    "threads.createShell": (id) => {
      const { cwd } = requireThread(id);
      const sessionId = randomUUID();
      spawnShellSession(sessionId, cwd);
      return { cwd, id: sessionId };
    },

    "threads.delete": (id) => threads.delete(id),

    "threads.deleteComment": (id, commentId) => {
      diffCommentStmts.delete(commentId, requireThread(id).id);
    },

    "threads.exitPlanMode": (id) => threads.exitPlanMode(id),

    "threads.getChat": (id) => threadSessions.getChat(requireThread(id).id),

    "threads.getDiff": (id) => {
      const thread = requireThread(id);
      return new GitWorktreeManager(thread.cwd).getDiff(thread.cwd, diffBase(thread));
    },

    "threads.interrupt": (id) => {
      threadSessions.interrupt(requireThread(id).id);
    },

    "threads.delegations": (id) => delegationStmts.list(requireThread(id).id),
    "threads.list": () => threadStmts.list(),

    "threads.listArchived": () => threadStmts.listArchived(),

    "threads.listComments": (id) => diffCommentStmts.listByThread(requireThread(id).id),

    "threads.markRead": (id) => threads.markRead(id),

    "threads.moveToWorktree": (id, options) => threads.moveToWorktree(id, options),

    "threads.organize": (id, change) => threads.organize(id, change),

    "threads.moveToProject": (id, projectId) => threads.moveToProject(id, projectId),

    "threads.regenerateTitle": (id) => threads.regenerateTitle(id),

    "threads.rebase": (id) => threads.rebase(id),

    "threads.rename": (id, title) => threads.rename(id, title),

    "threads.restart": (id) => threads.restart(id),

    "threads.config": (id) => threads.config(id),
    "threads.send": (id, text, clientId, options) => threads.send(id, text, clientId, options),

    "threads.setBaseBranch": (id, baseBranch) => threads.setBaseBranch(id, baseBranch),

    "threads.submitReview": async (id) => {
      const thread = requireThread(id);
      const comments = diffCommentStmts.listByThread(thread.id);
      if (comments.length === 0) {
        throw new Error("no comments to submit");
      }
      const message = buildReviewMessage(comments);
      await threads.send(thread.id, message);
      diffCommentStmts.deleteByThread(thread.id);
      return { message, ok: true };
    },

    "threads.unarchive": (id) => threads.unarchive(id),
  };
}
