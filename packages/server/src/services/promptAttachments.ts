import { constants } from "node:fs";
import { open, stat } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

import type { ContentBlock } from "@agentclientprotocol/sdk/unstable";

import type { PromptAttachment } from "@agentforge/common/types";

const INLINE_IMAGE_BUDGET = 5 * 1024 * 1024;
const imageTypes: Readonly<Record<string, string>> = {
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export async function validateAttachments(
  input: PromptAttachment[] = [],
): Promise<PromptAttachment[]> {
  if (!Array.isArray(input)) {
    throw new Error("Attachments must be a list of files.");
  }
  return Promise.all(
    input.map(async (item) => {
      const path = item?.path;
      if (typeof path !== "string" || !isAbsolute(path)) {
        throw new Error("Choose an attachment from your computer.");
      }
      const name = basename(path);
      if (!(await stat(path).catch(() => null))?.isFile()) {
        throw new Error(`Attachment is no longer available: ${name}`);
      }
      return { name, path };
    }),
  );
}

async function readImage(path: string, size: number): Promise<string | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) {
      return null;
    }
    const { buffer, bytesRead } = await file.read(Buffer.alloc(size), 0, size, 0);
    return bytesRead === size ? buffer.toString("base64") : null;
  } finally {
    await file.close();
  }
}

export async function promptWithAttachments(
  text: string,
  attachments: PromptAttachment[],
  supportsImages: boolean,
): Promise<ContentBlock[]> {
  const sizes = await Promise.all(
    attachments.map(async ({ path, name }) => {
      const file = await stat(path).catch(() => null);
      if (!file?.isFile()) {
        throw new Error(`Attachment is no longer available: ${name}`);
      }
      return file.size;
    }),
  );
  let remaining = INLINE_IMAGE_BUDGET;
  const blocks = await Promise.all(
    attachments.map(async ({ name, path }, index): Promise<ContentBlock> => {
      const uri = pathToFileURL(path).href;
      const mimeType = imageTypes[extname(name).toLowerCase()];
      const size = sizes[index];
      if (supportsImages && mimeType && size > 0 && size <= remaining) {
        remaining -= size;
        const data = await readImage(path, size);
        if (data) {
          return { type: "image", data, mimeType, uri };
        }
      }
      return { type: "resource_link", name, uri, size, mimeType };
    }),
  );
  return [{ type: "text", text: text || "Please review the attached files." }, ...blocks];
}
