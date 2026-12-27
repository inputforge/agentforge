import { randomUUID } from "node:crypto";
import { basename } from "node:path";

import type { ServerEvent } from "@agentforge/common/rpc";
import type { Project } from "@agentforge/common/types";
import { integrationStmts, projectStmts, threadStmts } from "../db/index.ts";
import { logger } from "../lib/logger.ts";
import { gitWatcher } from "./GitWatcher.ts";
import { detectLocalRepo, GitWorktreeManager } from "./GitWorktreeManager.ts";
import { threadSessions } from "./ThreadSessionManager.ts";

const log = logger.child("projects");

type BroadcastFn = (event: ServerEvent) => void;

export function requireProject(id: string): Project {
  // Renderer input: an absent id would otherwise reach SQLite as an unbindable `undefined`.
  const project = typeof id === "string" ? projectStmts.get.get(id) : null;
  if (!project) {
    throw new Error("project not found");
  }
  return project;
}

export function gitFor(projectId: string): GitWorktreeManager {
  return new GitWorktreeManager(requireProject(projectId).localPath);
}

/** The project's repo, reached through a thread. */
export function gitForThread(threadId: string): GitWorktreeManager {
  const thread = typeof threadId === "string" ? threadStmts.get(threadId) : null;
  if (!thread) {
    throw new Error("thread not found");
  }
  if (thread.projectId === null) {
    throw new Error("The system chat has no repository.");
  }
  return gitFor(thread.projectId);
}

export class ProjectService {
  constructor(private broadcast: BroadcastFn) {}

  /** Start watching every known project's refs. Called once at boot. */
  watchAll(): void {
    for (const project of projectStmts.list.all()) {
      gitWatcher.watchProject(project.id, project.localPath);
    }
  }

  /**
   * Register the repo containing `path`. Resolves to the repo root, so picking any folder
   * inside a repo adds the repo itself — and adding it twice is caught by root, not by
   * whichever subfolder was picked.
   */
  async add(path: string): Promise<Project> {
    if (typeof path !== "string" || !path.trim()) {
      throw new Error("path is required");
    }
    const detected = await detectLocalRepo(path);
    if (!detected) {
      throw new Error(`Not a git repository: ${path}`);
    }
    if (projectStmts.getByPath.get(detected.localPath)) {
      throw new Error(`Already added: ${detected.localPath}`);
    }

    const project: Project = {
      baseBranch: detected.baseBranch,
      createdAt: Date.now(),
      id: randomUUID(),
      localPath: detected.localPath,
      name: basename(detected.localPath),
      repoUrl: detected.repoUrl,
    };
    projectStmts.insert.run(project);
    gitWatcher.watchProject(project.id, project.localPath);
    log.info("project added", { id: project.id, localPath: project.localPath });

    this.broadcastProjects();
    return project;
  }

  async update(id: string, data: { name?: string; baseBranch?: string }): Promise<Project> {
    const project = requireProject(id);
    const name = data?.name?.trim() || project.name;
    const baseBranch = data?.baseBranch?.trim() || project.baseBranch;

    if (baseBranch !== project.baseBranch) {
      const branches = await new GitWorktreeManager(project.localPath).listBranches();
      if (!branches.some((branch) => branch.name === baseBranch)) {
        throw new Error(`Unknown branch: ${baseBranch}`);
      }
    }

    projectStmts.update.run({ $baseBranch: baseBranch, $id: id, $name: name });
    this.broadcastProjects();
    return requireProject(id);
  }

  /**
   * Forget a project: stop its agents, remove its worktrees, then delete the row (threads,
   * tasks and comments cascade). The repo itself is never touched beyond
   * `git worktree remove`.
   */
  async remove(id: string): Promise<void> {
    const project = requireProject(id);
    const threads = threadStmts.listByProject(id);

    await Promise.allSettled(
      threads.map(async (thread) => {
        gitWatcher.unwatchThread(thread.id);
        await threadSessions.discard(thread.id);
      }),
    );
    gitWatcher.unwatchProject(id);

    const git = new GitWorktreeManager(project.localPath);
    for (const thread of threads) {
      if (thread.mode === "worktree") {
        // Sequential: concurrent `git worktree` calls on one repo race on its admin files.
        // oxlint-disable-next-line no-await-in-loop
        await git.removeWorktree(thread.cwd);
      }
    }

    integrationStmts.deleteScope(id);
    projectStmts.delete.run(id);
    log.info("project removed", { id, localPath: project.localPath });

    this.broadcastProjects();
    this.broadcast({
      archivedThreads: threadStmts.listArchived(),
      threads: threadStmts.list(),
      type: "threads-sync",
    });
  }

  private broadcastProjects(): void {
    this.broadcast({ projects: projectStmts.list.all(), type: "projects-updated" });
  }
}
