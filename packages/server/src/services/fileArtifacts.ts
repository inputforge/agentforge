import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { isUtf8 } from "node:buffer";

import type {
  ArtifactReference,
  FileArtifact,
  FileArtifactContent,
} from "@agentforge/common/types";
import { broadcastNotification } from "../api/broadcast.ts";
import { fileArtifactStmts, projectDocStmts, projectStmts, threadStmts } from "../db/index.ts";

const MAX_BYTES = 25 * 1024 * 1024;

function mimeType(path: string, bytes: Buffer): string {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("latin1", 0, 6))) return "image/gif";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP")
    return "image/webp";
  if (bytes.includes(0) || !isUtf8(bytes)) return "application/octet-stream";
  return [".md", ".markdown"].includes(extname(path).toLowerCase())
    ? "text/markdown"
    : "text/plain";
}

function relativePath(raw: string): string {
  if (
    typeof raw !== "string" ||
    !raw ||
    raw.includes("\0") ||
    raw.includes(":") ||
    raw.length > 4096
  ) {
    throw new Error("Use a checkout-relative file path.");
  }
  const parts = raw.replaceAll("\\", "/").split("/");
  while (parts[0] === ".") parts.shift();
  if (
    !parts.length ||
    parts.some(
      (part) =>
        ["", ".", "..", ".git", ".agentforge"].includes(part.toLowerCase()) || /[. ]$/u.test(part),
    )
  ) {
    throw new Error("Use a checkout-relative path outside Git and AgentForge metadata.");
  }
  return parts.join("/");
}

/** Pin the file before reading. Never follow a link or read a stream, device or growing file. */
async function snapshot(cwd: string, path: string): Promise<Buffer> {
  const root = await realpath(cwd);
  let target = root;
  for (const part of path.split("/")) {
    target = join(target, part);
    // Each directory must be checked before looking inside it.
    // oxlint-disable-next-line no-await-in-loop
    if ((await lstat(target)).isSymbolicLink()) throw new Error("Cannot publish symbolic links.");
  }
  const before = await lstat(target);
  if (!before.isFile()) throw new Error("Choose a regular file.");
  if (before.size > MAX_BYTES) throw new Error("Artifacts are limited to 25 MiB per file.");
  const handle = await open(
    target,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const pinned = await handle.stat();
    const changed = new Error("The file changed while publishing. Try again.");
    if (
      !pinned.isFile() ||
      pinned.dev !== before.dev ||
      pinned.ino !== before.ino ||
      pinned.size !== before.size ||
      (await realpath(target)) !== target
    )
      throw changed;
    const bytes = Buffer.alloc(pinned.size);
    for (let offset = 0; offset < bytes.length;) {
      // oxlint-disable-next-line no-await-in-loop
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw changed;
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (after.size !== pinned.size || after.mtimeMs !== pinned.mtimeMs) throw changed;
    return bytes;
  } finally {
    await handle.close();
  }
}

function publisher(id: string) {
  const thread = typeof id === "string" && threadStmts.get(id);
  if (!thread || !thread.projectId || thread.archivedAt !== null)
    throw new Error("Choose a live project thread.");
  if (thread.planMode) throw new Error("Plan mode cannot publish artifacts.");
  return { ...thread, projectId: thread.projectId };
}

export const fileArtifacts = {
  list(projectId: string) {
    if (typeof projectId !== "string" || !projectStmts.get.get(projectId))
      throw new Error("Project not found.");
    return fileArtifactStmts.list({ projectId });
  },
  read(projectId: string, id: string, revision?: number): FileArtifactContent {
    if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1))
      throw new Error("Invalid revision.");
    const file =
      typeof projectId === "string" &&
      typeof id === "string" &&
      fileArtifactStmts.read(projectId, id, revision);
    if (!file) throw new Error("Artifact not found in this project.");
    return file;
  },
  async publish(threadId: string, raw: string): Promise<FileArtifact> {
    const { cwd } = publisher(threadId);
    const path = relativePath(raw);
    const bytes = await snapshot(cwd, path);
    const owner = publisher(threadId);
    if (owner.cwd !== cwd) throw new Error("The thread changed checkout. Try again.");
    const hash = createHash("sha256").update(bytes).digest("hex");
    const previous = fileArtifactStmts.latest(threadId, path);
    if (previous?.hash === hash) {
      const { hash: _hash, ...existing } = previous;
      return existing;
    }
    const file: FileArtifact = {
      projectId: owner.projectId,
      id: previous?.id ?? randomUUID(),
      revision: (previous?.revision ?? 0) + 1,
      kind: "file",
      threadId,
      author: owner.title,
      path,
      title: basename(path),
      mimeType: mimeType(path, bytes),
      size: bytes.length,
      updatedAt: Date.now(),
    };
    fileArtifactStmts.insert(file, hash, bytes);
    broadcastNotification({ type: "artifact-updated", artifact: file });
    return file;
  },
};

export function threadArtifacts(threadId: string): ArtifactReference[] {
  return [...projectDocStmts.artifacts(threadId), ...fileArtifactStmts.list({ threadId })];
}
