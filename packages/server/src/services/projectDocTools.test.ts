import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { closeDb, initDb, projectDocStmts, projectStmts, threadStmts } from "../db/index.ts";
import { initBroadcast, resetBroadcast } from "../api/broadcast.ts";
import { createHandlers, type ServerControl } from "../api/handlers.ts";
import { createAgentforgeTools } from "./agentforgeTools.ts";
import { ProjectService } from "./ProjectService.ts";
import { ThreadService } from "./ThreadService.ts";
import type { AgentTools } from "./ThreadSessionManager.ts";

function call(tools: AgentTools, name: string, args: Record<string, unknown> = {}) {
  return tools.handler({
    clientCapabilities: {},
    clientInfo: undefined,
    envelopeMeta: undefined,
    method: "tools/call",
    notify: async () => undefined,
    params: {
      _meta: {
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      },
      arguments: args,
      name,
    },
    protocolVersion: "2026-07-28",
    requestId: name,
    serverId: tools.name,
    signal: new AbortController().signal,
  });
}

test("project docs are shared through IPC and agent tools with isolated, attributed revisions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agentforge-project-docs-"));
  const broadcast = vi.fn();
  const projects = new ProjectService(broadcast);
  const threads = new ThreadService(broadcast, "/nonexistent/system");
  const handlers = createHandlers({
    projects,
    // Nothing here reaches the server's own methods.
    server: {} as ServerControl,
    threads,
  });
  const servers: AgentTools[] = [];

  function connect(id: string, projectId: string, planMode = false) {
    const thread = {
      agentType: "claude-code",
      archivedAt: null,
      assignment: null,
      baseBranch: null,
      branch: null,
      command: "claude",
      createdAt: 1,
      cwd: dir,
      id,
      initiative: null,
      mode: "local",
      planMode,
      projectId,
      sessionId: null,
      status: "idle",
      title: id,
      unread: false,
      updatedAt: 1,
    } as const;
    threadStmts.insert(thread);
    const tools = createAgentforgeTools(thread, threads, { broadcast, handlers });
    servers.push(tools);
    return tools;
  }

  try {
    initDb(dir);
    initBroadcast(broadcast);
    for (const id of ["project-a", "project-b"]) {
      projectStmts.insert.run({
        baseBranch: "main",
        createdAt: 1,
        id,
        localPath: join(dir, id),
        name: id,
        repoUrl: "",
      });
    }
    const writer = connect("Writer", "project-a");
    const reviewer = connect("Reviewer", "project-a", true);
    const other = connect("Other project", "project-b");

    const first = await handlers["docs.create"]("project-a", {
      markdown: "# First draft",
      title: "Plan",
    });
    expect(await call(writer, "list_docs")).toMatchObject({
      result: { content: [{ text: expect.stringContaining(first.id) }] },
    });
    expect(await call(other, "list_docs")).toMatchObject({ result: { content: [{ text: "[]" }] } });
    expect(await call(other, "read_doc", { id: first.id })).toMatchObject({
      result: { isError: true },
    });
    expect(
      await call(other, "update_doc", { id: first.id, markdown: "Foreign edit", revision: 1 }),
    ).toMatchObject({
      result: { isError: true },
    });
    expect(await call(reviewer, "read_doc", { id: first.id })).toMatchObject({
      result: { content: [{ text: expect.stringContaining("# First draft") }] },
    });
    expect(await call(reviewer, "create_doc", { title: "Read only" })).toMatchObject({
      result: { isError: true },
    });
    expect(
      await call(reviewer, "update_doc", { id: first.id, markdown: "Read only", revision: 1 }),
    ).toMatchObject({
      result: { isError: true },
    });

    expect(
      await call(writer, "update_doc", { id: first.id, markdown: "# Revised", revision: 1 }),
    ).toMatchObject({
      result: { content: [{ text: expect.stringContaining("# Revised") }] },
    });
    expect(broadcast).toHaveBeenLastCalledWith({
      doc: expect.objectContaining({
        author: "Writer",
        authorThreadId: "Writer",
        id: first.id,
        revision: 2,
      }),
      type: "doc-updated",
    });
    expect(() =>
      handlers["docs.update"]("project-a", first.id, 1, { markdown: "Stale", title: "Plan" }),
    ).toThrow(/revision 2/);
    expect(await handlers["docs.read"]("project-a", first.id)).toMatchObject({
      markdown: "# Revised",
      revision: 2,
    });
    expect(await handlers["docs.read"]("project-a", first.id, 1)).toMatchObject({
      markdown: "# First draft",
      revision: 1,
    });
    expect(await handlers["docs.history"]("project-a", first.id)).toMatchObject([
      { author: "Writer", revision: 2 },
      { author: "You", revision: 1 },
    ]);
    expect(await call(writer, "create_doc", { title: "Investigation" })).toMatchObject({
      result: { content: [{ text: expect.stringContaining("Investigation") }] },
    });

    threadStmts.delete("Writer");
    closeDb();
    initDb(dir);
    expect(await handlers["docs.list"]("project-a")).toHaveLength(2);
    expect(await handlers["docs.read"]("project-a", first.id)).toMatchObject({
      author: "Writer",
      revision: 2,
    });
    projectStmts.delete.run("project-a");
    expect(projectDocStmts.history("project-a", first.id)).toEqual([]);
    expect(() => handlers["docs.read"]("project-a", first.id)).toThrow(/project not found/);
  } finally {
    await Promise.all(servers.map((server) => server.close()));
    resetBroadcast();
    closeDb();
    rmSync(dir, { force: true, recursive: true });
  }
});
