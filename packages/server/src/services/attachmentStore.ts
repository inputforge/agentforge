/**
 * Files a remote client attached to a prompt. The agent reads attachments by path, so a
 * file from another machine is written here first.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import type { PromptAttachment } from "@agentforge/common/types";
import { logger } from "../lib/logger.ts";

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** Uploads are only needed until the prompt is sent; a week is generous. */
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const log = logger.child("attachments");

export class AttachmentStore {
  private readonly root: string;

  constructor(dataDir: string) {
    this.root = join(dataDir, "attachments");
  }

  async upload(name: string, data: string): Promise<PromptAttachment> {
    if (typeof name !== "string" || typeof data !== "string") {
      throw new Error("An attachment needs a name and its contents.");
    }
    // basename() alone keeps "..", which would escape the upload directory.
    const safeName = basename(name).replaceAll(/[\0/\\]/g, "_");
    if (!safeName || safeName === "." || safeName === "..") {
      throw new Error("That file name cannot be attached.");
    }
    const bytes = Buffer.from(data, "base64");
    if (bytes.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(`${safeName} is larger than 25 MB.`);
    }
    const dir = join(this.root, randomUUID());
    await mkdir(dir, { mode: 0o700, recursive: true });
    const path = join(dir, safeName);
    await writeFile(path, bytes, { mode: 0o600 });
    return { name: safeName, path };
  }

  /** Removes uploads older than the retention window. */
  async prune(): Promise<void> {
    const cutoff = Date.now() - RETENTION_MS;
    const dirs = await readdir(this.root).catch(() => []);
    await Promise.all(
      dirs.map(async (dir) => {
        const path = join(this.root, dir);
        const info = await stat(path).catch(() => null);
        if (info && info.mtimeMs < cutoff) {
          await rm(path, { force: true, recursive: true }).catch((error: unknown) => {
            log.warn("could not prune an attachment", { error, path });
          });
        }
      }),
    );
  }
}
