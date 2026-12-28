import { execFile } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { promisify } from "node:util";

import { isGeneratedFile } from "@agentforge/common/generatedFiles";
import type { DiffResult, GitBranchInfo } from "@agentforge/common/types";
import { errorMeta, logger } from "../lib/logger.ts";

const log = logger.child("git");
const execFileAsync = promisify(execFile);
const GIT_OUTPUT_LIMIT = 100 * 1024 * 1024;

async function runGit(cwd: string | undefined, args: string[], index?: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      env: { ...process.env, LC_ALL: "C", ...(index && { GIT_INDEX_FILE: index }) },
      encoding: "utf8",
      maxBuffer: GIT_OUTPUT_LIMIT,
    });
    return stdout;
  } catch (error) {
    const stderr =
      error && typeof error === "object" && "stderr" in error && typeof error.stderr === "string"
        ? error.stderr.trim()
        : "";
    throw new Error(stderr || `git ${args[0] ?? "command"} failed`, { cause: error });
  }
}

/** Probe before asking to initialize. Refuse a bare repo, Git internals or an unsafe checkout. */
export async function prepareProjectFolder(path: string, initialize: boolean): Promise<boolean> {
  if (typeof path !== "string" || !isAbsolute(path) || typeof initialize !== "boolean")
    throw new Error("Choose a project folder.");
  try {
    const inside = await runGit(path, ["rev-parse", "--is-inside-work-tree"]);
    if (inside.trim() !== "true")
      throw new Error("Choose a working checkout outside the Git metadata directory.");
    return true;
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !error.message.startsWith("fatal: not a git repository") ||
      existsSync(join(path, ".git"))
    )
      throw error;
  }
  if (!initialize) return false;
  await runGit(path, ["init", "--quiet", "--initial-branch=main"]);
  return true;
}

export interface DetectedRepo {
  localPath: string;
  baseBranch: string;
  /** origin's URL, or "" for a local-only repo. */
  repoUrl: string;
}

/**
 * Detect the git repo at `searchPath` (walks up to find .git).
 * Returns the repo root, current branch, and origin URL.
 * Returns null if the path is not inside a git repo.
 */
export async function detectLocalRepo(searchPath: string): Promise<DetectedRepo | null> {
  try {
    const localPath = (await runGit(searchPath, ["rev-parse", "--show-toplevel"])).trim();
    const baseBranch = await new GitWorktreeManager(localPath).currentBranch();

    let repoUrl = "";
    try {
      repoUrl = (await runGit(searchPath, ["remote", "get-url", "origin"])).trim();
    } catch {
      // no remote configured — that's fine, local-only repo
    }

    return { baseBranch, localPath, repoUrl };
  } catch {
    return null;
  }
}

/** Include new, non-ignored files in a single native patch. Intent-to-add entries
 * go into a temporary copy of the checkout index, never the user's staging area. */
async function workingTreeDiff(cwd: string, base: string): Promise<string> {
  const diff = [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    base,
    "--",
  ];
  const paths = await runGit(cwd, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ".",
    ":(exclude).agentforge/worktrees",
  ]);
  if (!paths) return runGit(cwd, diff);
  const temp = await mkdtemp(join(tmpdir(), "agentforge-diff-"));
  try {
    const index = join(temp, "index");
    const fileList = join(temp, "paths");
    const actualIndex = (
      await runGit(cwd, ["rev-parse", "--path-format=absolute", "--git-path", "index"])
    ).trim();
    if (existsSync(actualIndex)) await copyFile(actualIndex, index);
    await writeFile(fileList, paths);
    await runGit(
      cwd,
      [
        "--literal-pathspecs",
        "-c",
        "core.hooksPath=" + devNull,
        "-c",
        "core.splitIndex=false",
        "add",
        "--intent-to-add",
        "--pathspec-file-nul",
        "--pathspec-from-file=" + fileList,
      ],
      index,
    );
    return await runGit(cwd, diff, index);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export interface WorkingSnapshot {
  stash: string | null;
  untracked: string[];
}

export class GitWorktreeManager {
  constructor(private repoPath: string) {}

  async currentBranch(): Promise<string> {
    return (
      await runGit(this.repoPath, ["symbolic-ref", "--short", "HEAD"]).catch(() =>
        runGit(this.repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]),
      )
    ).trim();
  }

  async unborn(): Promise<boolean> {
    const ref = await runGit(this.repoPath, ["symbolic-ref", "-q", "HEAD"]).catch(() => null);
    return !!ref && !(await this.hasLocalBranch(ref.trim().slice("refs/heads/".length)));
  }

  async hasCommits(): Promise<boolean> {
    return !!(await runGit(this.repoPath, ["rev-list", "--all", "--max-count=1"])).trim();
  }

  async listBranches(): Promise<GitBranchInfo[]> {
    const raw = await runGit(this.repoPath, [
      "for-each-ref",
      "--format=%(refname:lstrip=2)%09%(HEAD)",
      "refs/heads",
    ]);
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name, marker] = line.split("\t");
        return { current: marker === "*", name };
      });
  }

  private async hasLocalBranch(branch: string): Promise<boolean> {
    const ref = `refs/heads/${branch}`;
    const refs = await runGit(this.repoPath, ["for-each-ref", "--format=%(refname)", ref]);
    return refs.split("\n").includes(ref);
  }

  /** Keep named refs live and pin checkout-relative expressions to a commit. */
  async resolveWorktreeBase(startPoint: string): Promise<{ commit: string; base: string }> {
    const commit = (
      await runGit(this.repoPath, [
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${startPoint}^{commit}`,
      ]).catch(async (error: Error) => {
        if (await this.unborn())
          throw new Error(
            "Make the first commit before creating a worktree, or use the current checkout.",
          );
        throw error;
      })
    ).trim();
    const ref = (
      await runGit(this.repoPath, [
        "rev-parse",
        "--symbolic-full-name",
        "--verify",
        "--end-of-options",
        startPoint,
      ])
    ).trim();
    const base = ref.startsWith("refs/") ? ref.replace(/^refs\/heads\//, "") : commit;
    return { base, commit };
  }

  async pull(baseBranch: string): Promise<void> {
    await runGit(this.repoPath, ["fetch", "origin"]);
    await runGit(this.repoPath, ["checkout", baseBranch]);
    await runGit(this.repoPath, ["pull", "--ff-only", "origin", baseBranch]);
  }

  async createWorktree(
    threadId: string,
    baseBranch: string,
  ): Promise<{ worktreePath: string; branch: string }> {
    const branch = `agent/${threadId}`;
    const worktreePath = join(this.repoPath, ".agentforge/worktrees", threadId);

    if (!existsSync(join(this.repoPath, ".agentforge/worktrees"))) {
      mkdirSync(join(this.repoPath, ".agentforge/worktrees"), {
        recursive: true,
      });
    }

    if (existsSync(worktreePath)) {
      const checkout = await runGit(worktreePath, ["rev-parse", "--show-toplevel"]);
      const head = await runGit(worktreePath, ["symbolic-ref", "-q", "HEAD"]);
      const commonDir = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
      const [projectGit, worktreeGit] = await Promise.all([
        runGit(this.repoPath, commonDir),
        runGit(worktreePath, commonDir),
      ]);
      if (
        realpathSync(checkout.trim()) !== realpathSync(worktreePath) ||
        head.trim() !== `refs/heads/${branch}` ||
        realpathSync(projectGit.trim()) !== realpathSync(worktreeGit.trim())
      ) {
        throw new Error(`Worktree path is occupied by a different checkout: ${worktreePath}`);
      }
      return { branch, worktreePath };
    }

    if (await this.hasLocalBranch(branch)) {
      await runGit(this.repoPath, ["worktree", "add", "--", worktreePath, branch]);
    } else {
      await runGit(this.repoPath, [
        "worktree",
        "add",
        "-b",
        branch,
        "--",
        worktreePath,
        baseBranch,
      ]);
    }
    log.info("worktree created", { branch, threadId, worktreePath });

    return { branch, worktreePath };
  }

  async removeWorktree(worktreePath: string): Promise<void> {
    try {
      await runGit(this.repoPath, ["worktree", "remove", worktreePath, "--force"]);
      log.info("worktree removed", { worktreePath });
    } catch (error) {
      log.debug("worktree already gone or remove failed", {
        worktreePath,
        ...errorMeta(error),
      });
    }
  }

  async getDiff(worktreePath: string, baseBranch: string): Promise<DiffResult> {
    let base: string;
    let isDiverged = false;
    let aheadCount = 0;
    if (baseBranch === "HEAD") {
      // Git can diff against its empty tree before the first commit, including edits
      // made after staging. Let Git compute the correct tree id for this repository.
      base = (
        await runGit(worktreePath, ["rev-parse", "--verify", "HEAD"]).catch(
          async (error: Error) => {
            if (!(await this.unborn())) throw error;
            return runGit(worktreePath, ["hash-object", "-t", "tree", devNull]);
          },
        )
      ).trim();
    } else {
      base = (await runGit(worktreePath, ["merge-base", baseBranch, "HEAD"])).trim();
      const [tip, count] = await Promise.all([
        runGit(worktreePath, ["rev-parse", baseBranch]),
        runGit(worktreePath, ["rev-list", "--count", base + "..HEAD"]),
      ]);
      isDiverged = tip.trim() !== base;
      aheadCount = Number.parseInt(count, 10) || 0;
    }
    const rawFull = await workingTreeDiff(worktreePath, base);
    const { filtered, generated } = partitionGeneratedDiff(rawFull, (path) =>
      readWorktreeFile(worktreePath, path),
    );

    const result = parseDiff(filtered);
    if (generated.trim()) {
      result.generatedRaw = generated;
    }
    result.isDiverged = isDiverged;
    result.aheadCount = aheadCount;
    return result;
  }

  /**
   * Capture this checkout's uncommitted work without touching it: tracked changes as a
   * dangling stash commit (`stash create` writes no ref and leaves the tree alone), plus the
   * list of untracked, non-ignored files.
   */
  async snapshotChanges(): Promise<WorkingSnapshot> {
    const stash = (await runGit(this.repoPath, ["stash", "create"])).trim() || null;
    const untracked = (
      await runGit(this.repoPath, ["ls-files", "--others", "--exclude-standard", "-z"])
    )
      .split("\0")
      .filter(Boolean);
    return {
      stash,
      untracked: untracked.filter((file) => !file.startsWith(".agentforge/worktrees/")),
    };
  }

  /** Replay a snapshot taken from this repo into one of its worktrees. */
  async applySnapshot(worktreePath: string, snapshot: WorkingSnapshot): Promise<void> {
    if (snapshot.stash) {
      await runGit(worktreePath, ["stash", "apply", snapshot.stash]);
    }
    for (const file of snapshot.untracked) {
      cpSync(join(this.repoPath, file), join(worktreePath, file), { recursive: true });
    }
  }

  async hasUncommittedChanges(worktreePath: string): Promise<boolean> {
    return (
      (await runGit(worktreePath, ["status", "--porcelain=v1", "--untracked-files=normal"])) !== ""
    );
  }

  async rebase(
    worktreePath: string,
    baseBranch: string,
    abortOnConflict = true,
  ): Promise<{ success: boolean; conflicted: boolean }> {
    log.debug("rebasing worktree", {
      abortOnConflict,
      baseBranch,
      worktreePath,
    });
    try {
      await runGit(worktreePath, ["rebase", baseBranch]);
      log.info("rebase complete", { baseBranch, worktreePath });
      return { conflicted: false, success: true };
    } catch (error) {
      const msg = String(error);
      if (msg.includes("CONFLICT") || msg.includes("conflict")) {
        log.warn("rebase conflict", {
          abortOnConflict,
          baseBranch,
          worktreePath,
        });
        if (abortOnConflict) {
          await runGit(worktreePath, ["rebase", "--abort"]).catch((abortErr) => {
            log.warn("rebase --abort failed", {
              worktreePath,
              ...errorMeta(abortErr),
            });
          });
        }
        return { conflicted: true, success: false };
      }
      log.error("rebase failed with unexpected error", {
        baseBranch,
        worktreePath,
        ...errorMeta(error),
      });
      throw error;
    }
  }
}

export function filterGeneratedDiff(
  raw: string,
  contentForPath?: (path: string) => string | null,
): string {
  return partitionGeneratedDiff(raw, contentForPath).filtered;
}

function partitionGeneratedDiff(
  raw: string,
  contentForPath?: (path: string) => string | null,
): { filtered: string; generated: string } {
  const sections = splitDiffSections(raw);
  const filteredSections: string[][] = [];
  const generatedSections: string[][] = [];

  for (const section of sections) {
    const path = diffSectionPath(section);
    if (!path || !isGeneratedFile(path, contentForPath?.(path) ?? diffSectionContent(section))) {
      filteredSections.push(section);
    } else {
      generatedSections.push(section);
    }
  }

  return {
    filtered: filteredSections.map((s) => s.join("\n")).join("\n"),
    generated: generatedSections.map((s) => s.join("\n")).join("\n"),
  };
}

function splitDiffSections(raw: string): string[][] {
  const sections: string[][] = [];
  let currentSection: string[] = [];

  for (const line of raw.split("\n")) {
    if (line.startsWith("diff --git") && currentSection.length > 0) {
      sections.push(currentSection);
      currentSection = [];
    }

    currentSection.push(line);
  }

  if (currentSection.some((line) => line.length > 0)) {
    sections.push(currentSection);
  }

  return sections;
}

function diffSectionPath(section: string[]): string | null {
  const oldPath = section.map((line) => parseDiffPathLine(line, "--- ", "a/")).find(Boolean);
  const newPath = section.map((line) => parseDiffPathLine(line, "+++ ", "b/")).find(Boolean);

  return newPath ?? oldPath ?? parseDiffGitPath(section[0] ?? "");
}

function parseDiffPathLine(line: string, marker: string, prefix: string): string | null {
  if (!line.startsWith(marker)) {
    return null;
  }

  const path = line.slice(marker.length).split("\t")[0];
  if (path === "/dev/null") {
    return null;
  }

  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

function parseDiffGitPath(line: string): string | null {
  const match = line.match(/^diff --git (?:"a\/([^"]+)"|a\/(\S+)) (?:"b\/([^"]+)"|b\/(\S+))/);
  return match?.[3] ?? match?.[4] ?? match?.[1] ?? match?.[2] ?? null;
}

function diffSectionContent(section: string[]): string {
  const content: string[] = [];
  let inChunk = false;

  for (const line of section) {
    if (line.startsWith("@@ ")) {
      inChunk = true;
      continue;
    }

    if (!inChunk) {
      continue;
    }

    if ((line.startsWith("+") && !line.startsWith("+++")) || line.startsWith(" ")) {
      content.push(line.slice(1));
    }
  }

  return content.join("\n");
}

function readWorktreeFile(worktreePath: string, path: string): string | null {
  try {
    const full = join(worktreePath, path);
    const stat = lstatSync(full);
    if (!stat.isFile() || stat.size > 1024 * 1024) return null;
    return readFileSync(full, "utf-8");
  } catch {
    return null;
  }
}

function parseDiff(raw: string): DiffResult {
  const files: DiffResult["files"] = [];
  let currentFile: DiffResult["files"][0] | null = null;
  let currentChunk: DiffResult["files"][0]["chunks"][0] | null = null;
  let newLineNo = 0;

  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const line of raw.split("\n")) {
    if (line.startsWith("diff --git")) {
      if (currentFile) {
        files.push(currentFile);
      }
      currentFile = { additions: 0, chunks: [], deletions: 0, path: parseDiffGitPath(line) ?? "" };
      currentChunk = null;
      newLineNo = 0;
    } else if (!currentChunk && currentFile && line.startsWith("--- a/")) {
      currentFile.path = parseDiffPathLine(line, "--- ", "a/") ?? currentFile.path;
    } else if (!currentChunk && currentFile && line.startsWith("+++ b/")) {
      currentFile.path = parseDiffPathLine(line, "+++ ", "b/") ?? currentFile.path;
    } else if (line.startsWith("@@ ") && currentFile) {
      // Parse "+new_start" from "@@ -old,count +new_start,count @@"
      const match = line.match(/\+(\d+)/);
      newLineNo = match ? Number.parseInt(match[1], 10) - 1 : 0;
      currentChunk = { header: line, lines: [] };
      currentFile.chunks.push(currentChunk);
    } else if (currentChunk && currentFile) {
      if (line.startsWith("+")) {
        currentChunk.lines.push({
          content: line.slice(1),
          lineNo: (newLineNo += 1),
          type: "add",
        });
        currentFile.additions += 1;
        totalAdditions += 1;
      } else if (line.startsWith("-")) {
        currentChunk.lines.push({ content: line.slice(1), type: "remove" });
        currentFile.deletions += 1;
        totalDeletions += 1;
      } else if (!line.startsWith("\\")) {
        currentChunk.lines.push({
          content: line.slice(1),
          lineNo: (newLineNo += 1),
          type: "context",
        });
      }
    }
  }

  if (currentFile) {
    files.push(currentFile);
  }

  return { files, raw, totalAdditions, totalDeletions };
}
