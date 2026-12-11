import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { SessionEvent } from "@agentforge/common/ipc";
import type { ProjectDoc } from "@agentforge/common/types";
import { projectDocStmts } from "../db/index.ts";
import { broadcastNotification } from "../ipc/broadcast.ts";
import { requireProject } from "./ProjectService.ts";

export const docInputSchema = z.object({
  markdown: z.string(),
  title: z.string().trim().min(1, "Title is required.").max(160),
});

export const docUpdateSchema = docInputSchema.partial();
export const docRevisionSchema = z.number().int().positive();

type DocAuthor = Pick<ProjectDoc, "author" | "authorThreadId">;
const user: DocAuthor = { author: "You", authorThreadId: null };

function read(projectId: string, id: string, revision?: number): ProjectDoc {
  const doc = typeof id === "string" && projectDocStmts.get(projectId, id, revision);
  if (!doc) throw new Error("Document not found in this project.");
  return { ...doc };
}

function publish(doc: ProjectDoc): ProjectDoc {
  if (projectDocStmts.insert(doc).changes === 0) {
    throw new Error("Document changed. Read the latest revision and reapply your edits.");
  }
  const { markdown: _markdown, ...summary } = doc;
  broadcastNotification({ doc: summary, type: "doc-updated" } satisfies SessionEvent);
  return doc;
}

export const projectDocs = {
  list(projectId: string) {
    return projectDocStmts.list(requireProject(projectId).id).map((doc) => Object.assign({}, doc));
  },
  read(projectId: string, id: string, revision?: number) {
    return read(requireProject(projectId).id, id, docRevisionSchema.optional().parse(revision));
  },
  history(projectId: string, id: string) {
    const project = requireProject(projectId);
    const revisions = typeof id === "string" ? projectDocStmts.history(project.id, id) : [];
    if (revisions.length === 0) throw new Error("Document not found in this project.");
    return revisions.map((revision) => Object.assign({}, revision));
  },
  create(projectId: string, input: unknown, author: DocAuthor = user) {
    const project = requireProject(projectId);
    return publish({
      ...docInputSchema.parse(input),
      ...author,
      id: randomUUID(),
      projectId: project.id,
      revision: 1,
      updatedAt: Date.now(),
    });
  },
  update(
    projectId: string,
    id: string,
    revision: number,
    input: unknown,
    author: DocAuthor = user,
  ) {
    const current = read(requireProject(projectId).id, id);
    if (current.revision !== docRevisionSchema.parse(revision)) {
      throw new Error(
        `Document is now at revision ${current.revision}. Read it and reapply your edits.`,
      );
    }
    const { markdown = current.markdown, title = current.title } = docUpdateSchema.parse(input);
    if (markdown === current.markdown && title === current.title) return current;
    return publish({
      ...current,
      ...author,
      markdown,
      title,
      revision: current.revision + 1,
      updatedAt: Date.now(),
    });
  },
};
