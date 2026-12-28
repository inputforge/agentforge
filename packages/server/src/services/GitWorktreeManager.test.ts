import { execFileSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { prepareProjectFolder, detectLocalRepo, GitWorktreeManager } from "./GitWorktreeManager.ts";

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

  it("only initializes a new folder on request and shows current files before the first commit", async () => {
    const repo = mkdtempSync(join(tmpdir(), "agentforge-blank-"));
    tempDirs.push(repo);
    writeFileSync(join(repo, "my file.txt"), "before\n");
    await expect(prepareProjectFolder(repo, false)).resolves.toBe(false);
    expect(existsSync(join(repo, ".git"))).toBe(false);
    await expect(prepareProjectFolder(repo, true)).resolves.toBe(true);
    const gitRepo = new GitWorktreeManager(repo);
    await expect(gitRepo.resolveWorktreeBase("main")).rejects.toThrow("first commit");
    expect((await gitRepo.getDiff(repo, "HEAD")).raw).toContain("+before");
    expect(existsSync(join(repo, ".git", "index"))).toBe(false);
    git(repo, "add", "my file.txt");
    writeFileSync(join(repo, "my file.txt"), "after\n");
    writeFileSync(join(repo, "[literal].txt"), "second\n");
    const before = readFileSync(join(repo, ".git", "index"));
    const diff = await gitRepo.getDiff(repo, "HEAD");
    expect(diff.raw).toContain("+after");
    expect(diff.raw).not.toContain("+before");
    expect(diff.files.map((f) => f.path)).toContain("my file.txt");
    expect(diff.totalAdditions).toBe(2);
    expect(readFileSync(join(repo, ".git", "index"))).toEqual(before);
    expect(git(repo, "show", ":my file.txt")).toBe("before");
    await expect(prepareProjectFolder(join(repo, ".git"), true)).rejects.toThrow("checkout");
  });

  it("includes reviewable untracked files but excludes ignored files and managed checkouts", async () => {
    const repo = createRepo();
    tempDirs.push(repo);
    const manager = new GitWorktreeManager(repo);
    const { worktreePath } = await manager.createWorktree("review", "main");
    writeFileSync(join(worktreePath, "child.txt"), "child\n");
    writeFileSync(join(repo, ".gitignore"), "private.txt\n");
    writeFileSync(join(repo, "private.txt"), "secret\n");
    writeFileSync(join(repo, "hello.txt"), "visible\n");
    const diff = await manager.getDiff(repo, "HEAD");
    expect(diff.raw).toContain("+visible");
    expect(diff.raw).not.toContain("secret");
    expect(diff.raw).not.toContain(".agentforge");
    expect((await manager.getDiff(worktreePath, "main")).raw).toContain("+child");
    expect(git(repo, "diff", "--cached")).toBe("");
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
