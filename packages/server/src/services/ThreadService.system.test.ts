import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";

import type { ServerEvent, ServerHandlers } from "@agentforge/common/rpc";

import { closeDb, initDb, projectStmts, threadStmts } from "../db/index.ts";
import { createHandlers, type ServerControl } from "../api/handlers.ts";
import { createAgentforgeTools } from "./agentforgeTools.ts";
import { roleInstructions } from "./initiativePrompts.ts";
import { ProjectService } from "./ProjectService.ts";
import { ThreadService } from "./ThreadService.ts";
import { threadSessions, type AgentTools } from "./ThreadSessionManager.ts";

vi.mock("./GitWatcher.ts", () => ({
  gitWatcher: { unwatchThread: () => undefined, watchThread: () => undefined },
}));

function call(tools: AgentTools, name: string, args: Record<string, unknown> = {}) {
  return tools.handler({
    clientCapabilities: {},
    clientInfo: undefined,
    envelopeMeta: undefined,
    method: name === "tools/list" ? name : "tools/call",
    notify: async () => undefined,
    params: {
      ...(name === "tools/list" ? {} : { arguments: args, name }),
      _meta: {
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      },
    },
    protocolVersion: "2026-07-28",
    requestId: name,
    serverId: tools.name,
    signal: new AbortController().signal,
  });
}

function parsed(response: Awaited<ReturnType<typeof call>>): unknown {
  if (!("result" in response)) throw new Error("tool call failed");
  const { content } = response.result as { content: { text: string }[] };
  return JSON.parse(content[0]!.text);
}

let dir: string;
let systemDir: string;
let broadcast: Mock<(event: ServerEvent) => void>;
let threads: ThreadService;
let handlers: ServerHandlers;
const tools: AgentTools[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agentforge-system-"));
  systemDir = join(dir, "system");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  initDb(join(dir, ".data"));
  projectStmts.insert.run({
    baseBranch: "main",
    createdAt: 1,
    id: "project",
    localPath: dir,
    name: "Example",
    repoUrl: "",
  });
  broadcast = vi.fn<(event: ServerEvent) => void>();
  threads = new ThreadService(broadcast, systemDir);
  handlers = createHandlers({
    projects: new ProjectService(broadcast),
    // No test here reaches the server's own methods.
    server: {} as ServerControl,
    threads,
  });
  vi.spyOn(threadSessions, "send").mockResolvedValue("started");
});

afterEach(async () => {
  await Promise.all(tools.splice(0).map((server) => server.close()));
  vi.restoreAllMocks();
  closeDb();
  rmSync(dir, { force: true, recursive: true });
});

test("starts one system chat outside every project", async () => {
  const thread = await threads.startSystemChat({
    agentType: "claude-code",
    prompt: "What is running?",
  });

  expect(thread).toMatchObject({ cwd: systemDir, mode: "local", projectId: null });
  expect(existsSync(systemDir)).toBe(true);
  expect(threadStmts.system()?.id).toBe(thread.id);
  expect(threadStmts.list()).toEqual([]);
  expect(broadcast).toHaveBeenCalledWith({ thread, type: "system-updated" });
  expect(threadSessions.send).toHaveBeenCalledWith(
    thread,
    "What is running?",
    undefined,
    expect.objectContaining({ origin: { kind: "user" } }),
  );
  expect(roleInstructions(thread, "What is running?")).toContain("[AgentForge system]");

  await expect(
    threads.startSystemChat({ agentType: "claude-code", prompt: "Again" }),
  ).rejects.toThrow(/already running/);
  await expect(threads.archive(thread.id)).rejects.toThrow(/no project/);
  await expect(threads.moveToWorktree(thread.id)).rejects.toThrow(/no project/);
  expect(() => threads.startInitiative(thread.id, "Ship it")).toThrow(/no project/);

  await threads.delete(thread.id);
  expect(threadStmts.system()).toBeNull();
  expect(broadcast).toHaveBeenLastCalledWith({ thread: null, type: "system-updated" });
});

test("needs a first message", async () => {
  await expect(threads.startSystemChat({ agentType: "codex", prompt: "  " })).rejects.toThrow(
    /required/,
  );
  expect(threadStmts.system()).toBeNull();
});

test("gives the system agent cross-project tools, without project ones", async () => {
  const system = await threads.startSystemChat({ agentType: "claude-code", prompt: "Hi" });
  const project = await threads.create({
    agentType: "claude-code",
    mode: "local",
    planMode: false,
    projectId: "project",
    prompt: "",
    title: "Existing",
  });
  const server = createAgentforgeTools(system, threads, { broadcast, handlers });
  tools.push(server);

  const listed = await call(server, "tools/list");
  if (!("result" in listed)) throw new Error("tools/list failed");
  const names = (listed.result as { tools: { name: string }[] }).tools.map(({ name }) => name);
  expect(names).toEqual(
    expect.arrayContaining(["list_projects", "list_threads", "spawn_agent", "send_message"]),
  );
  expect(
    names.filter((name) => ["list_docs", "create_task", "start_initiative"].includes(name)),
  ).toEqual([]);

  expect(parsed(await call(server, "list_projects"))).toEqual([
    { baseBranch: "main", localPath: dir, name: "Example", projectId: "project" },
  ]);
  expect(parsed(await call(server, "list_threads"))).toEqual([
    expect.objectContaining({ project: "Example", threadId: project.id }),
  ]);

  expect(await call(server, "spawn_agent", { kind: "worker", prompt: "Fix it" })).toMatchObject({
    result: { content: [{ text: expect.stringContaining("projectId") }], isError: true },
  });
  const worker = parsed(
    await call(server, "spawn_agent", {
      kind: "worker",
      mode: "local",
      projectId: "project",
      prompt: "Fix it",
    }),
  );
  expect(worker).toMatchObject({ project: "Example", projectId: "project" });
});

test("lets the system agent run AgentForge, short of pairing, credentials and itself", async () => {
  const system = await threads.startSystemChat({ agentType: "claude-code", prompt: "Hi" });
  const project = await threads.create({
    agentType: "claude-code",
    mode: "local",
    planMode: false,
    projectId: "project",
    prompt: "",
    title: "Existing",
  });
  const server = createAgentforgeTools(system, threads, { broadcast, handlers });
  tools.push(server);

  expect(
    parsed(
      await call(server, "control_agentforge", {
        method: "projects.update",
        params: ["project", { name: "Renamed" }],
      }),
    ),
  ).toMatchObject({ id: "project", name: "Renamed" });
  expect(
    parsed(
      await call(server, "control_agentforge", {
        method: "threads.rename",
        params: [project.id, "Retitled"],
      }),
    ),
  ).toMatchObject({ id: project.id, title: "Retitled" });
  expect(threadStmts.get(project.id)?.title).toBe("Retitled");

  expect(
    await call(server, "control_agentforge", { method: "threads.delete", params: [system.id] }),
  ).toMatchObject({ result: { isError: true } });
  expect(threadStmts.system()?.id).toBe(system.id);

  expect(
    await call(server, "control_agentforge", {
      method: "threads.rename",
      params: ["missing", "x"],
    }),
  ).toMatchObject({ result: { isError: true } });
  expect(
    await call(server, "control_agentforge", { method: "devices.invite", params: ["host"] }),
  ).toMatchObject({ result: { isError: true } });
});

test("lets the system agent show things in the UI", async () => {
  const system = await threads.startSystemChat({ agentType: "claude-code", prompt: "Hi" });
  const project = await threads.create({
    agentType: "claude-code",
    mode: "local",
    planMode: false,
    projectId: "project",
    prompt: "",
    title: "Existing",
  });
  const server = createAgentforgeTools(system, threads, { broadcast, handlers });
  tools.push(server);

  const target = { page: "thread", panel: "diff", threadId: project.id };
  expect(parsed(await call(server, "open_in_ui", { target }))).toEqual({ opened: "thread" });
  expect(broadcast).toHaveBeenLastCalledWith({ target, type: "navigate" });

  broadcast.mockClear();
  for (const missing of [
    { page: "thread", threadId: "missing" },
    { page: "project", projectId: "missing" },
    { docId: "missing", page: "doc", projectId: "project" },
    { coordinatorId: project.id, page: "initiative", projectId: "project" },
  ]) {
    expect(await call(server, "open_in_ui", { target: missing })).toMatchObject({
      result: { isError: true },
    });
  }
  expect(broadcast).not.toHaveBeenCalled();
});
