import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

import type { DirectoryListing } from "@agentforge/common/rpc";

const MAX_ENTRIES = 2000;

const isGitRepo = (path: string) => existsSync(join(path, ".git"));

/**
 * A directory's visible subdirectories: enough to walk to a repository on a machine the
 * user cannot open a file dialog on.
 */
export async function listDirectory(path?: string): Promise<DirectoryListing> {
  if (path !== undefined && (typeof path !== "string" || !isAbsolute(path))) {
    throw new Error("Give an absolute path.");
  }
  const dir = resolve(path ?? homedir());
  let dirents;
  try {
    dirents = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new Error(
      code === "ENOENT"
        ? `${dir} does not exist.`
        : code === "ENOTDIR"
          ? `${dir} is not a directory.`
          : `Cannot open ${dir}.`,
      { cause: error },
    );
  }
  const entries = dirents
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .toSorted((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
    .slice(0, MAX_ENTRIES)
    .map((name) => {
      const entryPath = join(dir, name);
      return { isGitRepo: isGitRepo(entryPath), name, path: entryPath };
    });
  const parent = dirname(dir);
  return { entries, isGitRepo: isGitRepo(dir), parent: parent === dir ? null : parent, path: dir };
}
