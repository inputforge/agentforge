import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { fileArtifacts } from "./fileArtifacts.ts";
import { failure, text } from "./mcpResults.ts";
import { requireProjectThread } from "./ThreadService.ts";

const PAGE_SIZE = 16_000;

export function registerArtifactTools(server: McpServer, threadId: string): void {
  server.registerTool(
    "publish_artifact",
    {
      description:
        "Save a versioned snapshot of a finished file for this project and your parent. Use a checkout-relative path to one regular file up to 25 MiB. Publish only intended deliverables, never secrets. Unchanged files keep their revision.",
      inputSchema: z.strictObject({ path: z.string().min(1) }),
    },
    async ({ path }) => {
      try {
        return text(await fileArtifacts.publish(threadId, path));
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );
  server.registerTool(
    "list_artifacts",
    {
      description:
        "List the latest published file snapshots in this project, optionally by author thread. For shared Markdown documents use list_docs.",
      inputSchema: z.strictObject({ threadId: z.string().optional() }),
    },
    ({ threadId: author }) =>
      text(
        fileArtifacts
          .list(requireProjectThread(threadId).projectId)
          .filter((file) => !author || author === file.threadId),
      ),
  );
  server.registerTool(
    "read_artifact",
    {
      description:
        "Read a published file in this project by id. Returns a page of UTF-8 text or metadata for binary files. Use nextOffset for longer text. Omit revision for the latest.",
      inputSchema: z.strictObject({
        id: z.string().min(1),
        revision: z.number().int().positive().optional(),
        offset: z.number().int().nonnegative().optional(),
      }),
    },
    ({ id, revision, offset = 0 }) => {
      try {
        const { bytes, ...file } = fileArtifacts.read(
          requireProjectThread(threadId).projectId,
          id,
          revision,
        );
        if (!file.mimeType.startsWith("text/")) return text(file);
        const body = new TextDecoder().decode(bytes);
        // nextOffset counts UTF-16 code units. Keep a surrogate pair on the same page.
        let end = offset + PAGE_SIZE;
        if (end < body.length && body.codePointAt(end - 1)! > 0xffff) end--;
        return text({
          ...file,
          text: body.slice(offset, end),
          nextOffset: end < body.length ? end : null,
        });
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );
}
