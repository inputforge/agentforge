import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { join } from "node:path";

import type { ServerEvent } from "@agentforge/common/rpc";
import type { DiffResult, Thread } from "@agentforge/common/types";
import { threadStmts } from "../db/index.ts";
import { errorMeta, logger } from "../lib/logger.ts";
import { GitWorktreeManager } from "./GitWorktreeManager.ts";

const log = logger.child("git-watcher");

/**
 * What a thread's diff compares against. A local thread shares the user's checkout, so its
 * changes are whatever is uncommitted there: HEAD is the base.
 */
export function diffBase(thread: Thread): string {
  return (
    thread.verification?.baseCommit ??
    (thread.mode === "worktree" ? thread.baseBranch : null) ??
    "HEAD"
  );
}

type BroadcastFn = (event: ServerEvent) => void;

/**
 * Pushes git state to the renderer without polling: each project's branch refs,
 * and each live thread's checkout (for live diffs).
 *
 * Watcher and debounce keys are namespaced by project id, so two repos with a `main`
 * branch never coalesce into one another's timers.
 */
class GitWatcher {
  private watchers = new Map<string, FSWatcher>();
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private broadcast: BroadcastFn | null = null;

  init(broadcast: BroadcastFn): void {
    this.broadcast = broadcast;
  }

  watchProject(projectId: string, localPath: string): void {
    const gitDir = join(localPath, ".git");

    // Non-recursive: catches packed-refs as a direct child of .git/
    this.addWatcher(`project:${projectId}:root`, gitDir, false, (filename) => {
      this.handleGitChange(projectId, filename);
    });

    // Recursive: catches local branches, remote-tracking refs, and tags.
    this.addWatcher(`project:${projectId}:refs`, join(gitDir, "refs"), true, (filename) => {
      this.handleGitChange(projectId, `refs/${filename}`);
    });
  }

  unwatchProject(projectId: string): void {
    this.closeMatching(`project:${projectId}:`);
  }

  /** Live diffs for a thread: its worktree, or for a local thread the project root. */
  watchThread(thread: Thread): void {
    const base = diffBase(thread);
    this.addWatcher(`thread:${thread.id}`, thread.cwd, true, (filename) => {
      if (
        filename === ".git" ||
        filename.startsWith(".git/") ||
        filename.startsWith(".agentforge/worktrees/")
      ) {
        return;
      }
      this.debounce(`diff:${thread.id}`, () => this.pushDiff(thread.id, thread.cwd, base), 800);
    });
  }

  unwatchThread(threadId: string): void {
    this.watchers.get(`thread:${threadId}`)?.close();
    this.watchers.delete(`thread:${threadId}`);
    this.clearTimer(`diff:${threadId}`);
  }

  stop(): void {
    for (const w of this.watchers.values()) {
      w.close();
    }
    this.watchers.clear();
    for (const t of this.debounceTimers.values()) {
      clearTimeout(t);
    }
    this.debounceTimers.clear();
  }

  private addWatcher(
    key: string,
    dir: string,
    recursive: boolean,
    onFile: (filename: string) => void,
  ): void {
    this.watchers.get(key)?.close();
    try {
      const w = watch(dir, { recursive }, (_evt, filename) => {
        if (filename) {
          onFile(filename.replaceAll(/\\/g, "/"));
        }
      });
      // FSEvents can report resource exhaustion after watch() has succeeded.
      // An unavailable watch should leave the checkout usable for manual refresh.
      w.on("error", (error) => {
        if (this.watchers.get(key) === w) this.watchers.delete(key);
        w.close();
        log.warn("watch failed", { dir, recursive, ...errorMeta(error) });
      });
      this.watchers.set(key, w);
    } catch (error) {
      log.warn("watch failed", { dir, recursive, ...errorMeta(error) });
    }
  }

  private closeMatching(prefix: string): void {
    for (const [key, w] of this.watchers) {
      if (key.startsWith(prefix)) {
        w.close();
        this.watchers.delete(key);
      }
    }
    for (const key of this.debounceTimers.keys()) {
      if (key.startsWith(prefix)) {
        this.clearTimer(key);
      }
    }
  }

  private handleGitChange(projectId: string, filename: string): void {
    const ns = `project:${projectId}:`;
    const branchesUpdated = () => this.broadcast?.({ projectId, type: "branches-updated" });
    if (filename.startsWith("refs/") && !filename.endsWith(".lock")) {
      const ref = filename.replace(/^refs\/heads\//, "");
      this.debounce(`${ns}ref:${ref}`, () => this.onRefChanged(projectId, ref), 300);
    }
    if (filename.startsWith("refs/heads/") || filename === "HEAD" || filename === "packed-refs") {
      this.debounce(`${ns}branches-updated`, branchesUpdated, 200);
    }
    if (filename === "HEAD" || filename === "index") {
      this.debounce(ns + "local", () => this.onRefChanged(projectId, "HEAD"), 300);
    }
    if (filename === "packed-refs") {
      this.debounce(`${ns}packed-refs`, () => this.onRefChanged(projectId), 300);
    }
  }

  private onRefChanged(projectId: string, ref?: string): void {
    for (const thread of threadStmts.listByProject(projectId)) {
      if (thread.archivedAt !== null || thread.lifetime === "disposable") {
        continue;
      }
      if (
        thread.mode === "local" ||
        ref === undefined ||
        thread.branch === ref ||
        thread.baseBranch === ref
      ) {
        this.debounce(
          `diff:${thread.id}`,
          () => this.pushDiff(thread.id, thread.cwd, diffBase(thread)),
          300,
        );
      }
    }
  }

  private async pushDiff(threadId: string, cwd: string, base: string): Promise<void> {
    try {
      const diff: DiffResult = await new GitWorktreeManager(cwd).getDiff(cwd, base);
      this.broadcast?.({ diff, threadId, type: "diff-updated" });
    } catch (error) {
      log.debug("pushDiff error", { threadId, ...errorMeta(error) });
    }
  }

  private clearTimer(key: string): void {
    const timer = this.debounceTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.debounceTimers.delete(key);
    }
  }

  private debounce(key: string, fn: () => void, ms: number): void {
    this.clearTimer(key);
    this.debounceTimers.set(
      key,
      setTimeout(() => {
        this.debounceTimers.delete(key);
        void fn();
      }, ms),
    );
  }
}

export const gitWatcher = new GitWatcher();
