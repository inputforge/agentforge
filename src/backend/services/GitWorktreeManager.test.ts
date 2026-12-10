import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { detectLocalRepo, GitWorktreeManager } from "./GitWorktreeManager.ts";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function createRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "agentforge-git-"));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "agentforge@example.com");
  git(repo, "config", "user.name", "AgentForge Test");
  writeFileSync(join(repo, "tracked.txt"), "initial\n");
  git(repo, "add", "-A");
  git(repo, "commit", "--no-gpg-sign", "-q", "-m", "initial");
  return repo;
}

describe("GitWorktreeManager", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("detects a repository from a nested directory and lists all local branches", async () => {
    const repo = createRepo();
    tempDirs.push(repo);
    const nested = join(repo, "nested", "directory");
    mkdirSync(nested, { recursive: true });
    git(repo, "branch", "feature");
    git(repo, "branch", "agent/internal");

    await expect(detectLocalRepo(nested)).resolves.toEqual({
      baseBranch: "main",
      localPath: realpathSync(repo),
      repoUrl: "",
    });

    const manager = new GitWorktreeManager(repo);
    await expect(manager.currentBranch()).resolves.toBe("main");
    await expect(manager.listBranches()).resolves.toEqual([
      { current: false, name: "agent/internal" },
      { current: false, name: "feature" },
      { current: true, name: "main" },
    ]);
  });

  it("resolves remote refs and relative commits to worktree bases", async () => {
    const repo = createRepo();
    tempDirs.push(repo);
    const manager = new GitWorktreeManager(repo);
    const initial = git(repo, "rev-parse", "HEAD");
    git(repo, "update-ref", "refs/remotes/origin/main", initial);
    git(repo, "commit", "--no-gpg-sign", "--allow-empty", "-qm", "second");
    await expect(manager.resolveWorktreeBase("origin/main")).resolves.toEqual({
      base: "refs/remotes/origin/main",
      commit: initial,
    });
    await expect(manager.resolveWorktreeBase("HEAD~1")).resolves.toEqual({
      base: initial,
      commit: initial,
    });
    const { worktreePath } = await manager.createWorktree("from-ref", initial);
    expect(git(worktreePath, "rev-parse", "HEAD")).toBe(initial);
    await expect(manager.createWorktree("invalid", "missing-ref")).rejects.toThrow("missing-ref");
  });

  it("checks existing checkout identity and skips managed worktrees in snapshots", async () => {
    const repo = createRepo();
    tempDirs.push(repo);
    const manager = new GitWorktreeManager(repo);
    const worktree = await manager.createWorktree("existing", "main");
    await expect(manager.createWorktree("existing", "main")).resolves.toEqual(worktree);
    const occupied = join(repo, ".agentforge", "worktrees", "occupied");
    mkdirSync(occupied);
    writeFileSync(join(repo, "keep.txt"), "keep\n");
    await expect(manager.createWorktree("occupied", "main")).rejects.toThrow("different checkout");
    await expect(manager.snapshotChanges()).resolves.toMatchObject({ untracked: ["keep.txt"] });
  });
});
