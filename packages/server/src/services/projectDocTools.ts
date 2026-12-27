import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { failure, text } from "./mcpResults.ts";
import {
  docInputSchema,
  docRevisionSchema,
  docUpdateSchema,
  projectDocs,
} from "./ProjectDocService.ts";
import { requireProjectThread } from "./ThreadService.ts";

export function registerProjectDocTools(server: McpServer, threadId: string): void {
  const thread = () => requireProjectThread(threadId);
  const docId = z.string().min(1).describe("Document ID from list_docs or create_doc");

  server.registerTool(
    "list_docs",
    {
      description: "List the shared AgentForge documents in this thread's project.",
      inputSchema: z.object({}),
    },
    () => text(projectDocs.list(thread().projectId)),
  );

  server.registerTool(
    "read_doc",
    {
      description:
        "Read a shared project document and its revision. Defaults to the latest revision.",
      inputSchema: z.object({ id: docId, revision: docRevisionSchema.optional() }),
    },
    ({ id, revision }) => text(projectDocs.read(thread().projectId, id, revision)),
  );

  server.registerTool(
    "create_doc",
    {
      description:
        "Create a shared Markdown document in this project, such as a brief or investigation. " +
        "Other threads in this project can open it by id.",
      inputSchema: docInputSchema.extend({ markdown: docInputSchema.shape.markdown.default("") }),
    },
    (input) => {
      const { id, title, planMode, projectId } = thread();
      if (planMode) return failure("Plan mode can read project documents but cannot create them.");
      return text(projectDocs.create(projectId, input, { author: title, authorThreadId: id }));
    },
  );

  server.registerTool(
    "update_doc",
    {
      description:
        "Update a shared document in this project. Pass the revision returned by read_doc. " +
        "When changing the Markdown, pass the full body. If an edit conflicts, read the latest " +
        "revision and reapply your intended changes.",
      inputSchema: docUpdateSchema.extend({ id: docId, revision: docRevisionSchema }),
    },
    ({ id, revision, ...input }) => {
      const { id: authorThreadId, title, planMode, projectId } = thread();
      if (planMode) return failure("Plan mode can read project documents but cannot edit them.");
      return text(
        projectDocs.update(projectId, id, revision, input, { author: title, authorThreadId }),
      );
    },
  );
}
