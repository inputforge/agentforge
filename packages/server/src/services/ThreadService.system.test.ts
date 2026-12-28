import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";

import type { ServerEvent, ServerHandlers } from "@agentforge/common/rpc";

import { closeDb, initDb, projectStmts, threadStmts } from "../db/index.ts";
import { createHandlers, type ServerControl } from "../api/handlers.ts";
import * as agentConfig from "./agentConfig.ts";
import { createAgentforgeTools } from "./agentforgeTools.ts";
import { monitorFleet } from "./fleet.ts";
import { roleInstructions } from "./initiativePrompts.ts";
import { ProjectService } from "./ProjectService.ts";
import { ThreadService } from "./ThreadService.ts";
import { threadSessions, type AgentTools } from "./ThreadSessionManager.ts";

vi.mock("./GitWatcher.ts", async () => ({
  ...(await vi.importActual<typeof import("./GitWatcher.ts")>("./GitWatcher.ts")),
  gitWatcher: {
    watchProject: () => undefined,
    unwatchThread: () => undefined,
    watchThread: () => undefined,
  },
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
  threads.stopWaking();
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

test("project agents discover and select another provider's model before starting a thread", async () => {
  const parent = await threads.create({
    agentType: "claude-code",
    projectId: "project",
    mode: "local",
    planMode: false,
    prompt: "",
  });
  const server = createAgentforgeTools(parent, threads, { broadcast, handlers });
  tools.push(server);
  const models = [
    {
      category: "model",
      id: "provider-model",
      name: "Model",
      current: "a",
      choices: [{ id: "b", name: "B" }],
    },
  ] as const;
  vi.spyOn(agentConfig, "discoverConfig").mockResolvedValue([
    { ...models[0], choices: [...models[0].choices] },
  ]);
  expect(parsed(await call(server, "orchestrator_capabilities", { agentType: "codex" }))).toEqual({
    agentType: "codex",
    models,
  });
  const args = { kind: "worker", agentType: "codex", mode: "local" };
  expect(await call(server, "spawn_agent", { ...args, model: "missing" })).toMatchObject({
    result: { isError: true },
  });
  expect(threadStmts.list()).toHaveLength(1);
  const child = parsed(
    await call(server, "spawn_agent", { ...args, model: "b", title: "Investigate latency" }),
  ) as {
    threadId: string;
  };
  expect(parsed(await call(server, "search_threads", { query: "LATENCY" }))).toMatchObject([
    { threadId: child.threadId },
  ]);
  expect(parsed(await call(server, "list_delegations", { activeOnly: true }))).toMatchObject([
    { threadId: child.threadId, parentId: parent.id, status: "created" },
  ]);
  expect(parsed(await call(server, "read_thread", { threadId: child.threadId }))).toMatchObject({
    agentType: "codex",
    preferredConfig: { "provider-model": "b" },
  });
});

test("delegates to a paired machine and delivers a result once after reconnect", async () => {
  const parent = await threads.create({
    agentType: "codex",
    projectId: "project",
    mode: "local",
    prompt: "",
    planMode: false,
  });
  const server = createAgentforgeTools(parent, threads, { broadcast, handlers });
  tools.push(server);
  const threadId = "bdda4883-1de3-4594-967b-32197b43d29b";
  let online = false;
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const stop = monitorFleet(async (id, raw) => {
    if (!id)
      return [
        {
          serverId: "peer",
          name: "Remote",
          projects: [{ name: "Demo", id: "repo", localPath: "/demo", baseBranch: "main" }],
        },
      ];
    expect(id).toBe("peer");
    const { action } = raw as { action: string };
    if (action === "spawn") return { threadId, title: "Review", agentType: "codex" };
    if (action === "read") return { threadId, title: "Review" };
    if (!online) throw new Error("offline");
    return { status: "completed", startedAt: 1, finishedAt: 2, result: "Reviewed" };
  });
  try {
    expect(parsed(await call(server, "list_projects", { fleet: true }))).toContainEqual(
      expect.objectContaining({ serverId: "peer", projectId: "repo" }),
    );
    expect(
      parsed(
        await call(server, "spawn_agent", {
          kind: "worker",
          serverId: "peer",
          projectId: "repo",
          prompt: "Review",
        }),
      ),
    ).toMatchObject({ threadId });
    expect(parsed(await call(server, "read_thread", { threadId }))).toMatchObject({
      title: "Review",
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(threadSessions.send).not.toHaveBeenCalled();
    online = true;
    await vi.advanceTimersByTimeAsync(9000);
    expect(threadSessions.send).toHaveBeenCalledTimes(1);
    expect(parsed(await call(server, "list_delegations"))).toMatchObject([
      { threadId, status: "completed", result: "Reviewed" },
    ]);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

test("destination accepts workers but refuses onward routing", async () => {
  const worker = { kind: "worker", projectId: "project", mode: "local", agentType: "codex" };
  const request = { action: "spawn", sender: { id: "parent", title: "Remote" }, worker };
  const run = handlers["fleet.worker"];
  await expect(run({ ...request, worker: { ...worker, serverId: "another" } })).rejects.toThrow();
  const child = (await run(request)) as { threadId: string };
  expect(await run({ action: "status", threadId: child.threadId })).toMatchObject({
    status: "created",
    parentId: "parent",
  });
});

test("a new repository supports a thread, a local child and a versioned artifact before its first commit", async () => {
  const repo = mkdtempSync(join(dir, "empty-"));
  execFileSync("git", ["init", "-q", "-b", "trunk"], { cwd: repo });
  const project = await handlers["projects.add"](repo);
  expect(project.baseBranch).toBe("trunk");
  const parent = await threads.create({
    agentType: "codex",
    mode: "local",
    planMode: false,
    projectId: project.id,
    prompt: "",
  });
  const server = createAgentforgeTools(parent, threads, { broadcast, handlers });
  tools.push(server);
  const spawned = parsed(
    await call(server, "spawn_agent", {
      kind: "worker",
      title: "Research",
      prompt: "Write findings",
    }),
  ) as { threadId: string };
  const child = threadStmts.get(spawned.threadId)!;
  expect(child).toMatchObject({ parentThreadId: parent.id, mode: "local", cwd: parent.cwd });
  const worker = createAgentforgeTools(child, threads, { broadcast, handlers });
  tools.push(worker);
  const doc = parsed(
    await call(worker, "create_doc", { title: "Findings", markdown: "Initial result" }),
  ) as { id: string };
  expect(parsed(await call(server, "read_doc", { id: doc.id }))).toMatchObject({
    markdown: "Initial result",
  });
  await handlers["docs.update"](project.id, doc.id, 1, {
    title: "Reviewed",
    markdown: "User revision",
  });
  writeFileSync(join(repo, "first.txt"), "Hello\n");
  execFileSync("git", ["add", "first.txt"], { cwd: repo });
  expect(await handlers["threads.getDiff"](child.id)).toMatchObject({ totalAdditions: 1 });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--no-gpg-sign",
      "-qm",
      "First",
    ],
    { cwd: repo },
  );
  const isolated = parsed(
    await call(server, "spawn_agent", { kind: "worker", title: "Implementation" }),
  ) as { threadId: string };
  expect(threadStmts.get(isolated.threadId)).toMatchObject({
    mode: "worktree",
    parentThreadId: parent.id,
    baseBranch: "trunk",
  });
  closeDb();
  initDb(join(dir, ".data"));
  expect((await handlers["threads.list"]()).find((t) => t.id === child.id)?.parentThreadId).toBe(
    parent.id,
  );
  expect(await handlers["docs.list"](project.id)).toMatchObject([
    { id: doc.id, contributorThreadIds: [child.id], revision: 2 },
  ]);
  expect(parsed(await call(server, "list_delegations", { threadId: child.id }))).toMatchObject([
    { threadId: child.id, artifacts: [{ id: doc.id, revision: 1 }] },
  ]);
  expect(parsed(await call(server, "read_doc", { id: doc.id, revision: 1 }))).toMatchObject({
    markdown: "Initial result",
  });
});

test("spawn_agent and close_agent own both lifetimes without creating unrelated project conversations", async () => {
  const input = {
    agentType: "codex",
    mode: "local",
    planMode: false,
    projectId: "project",
    prompt: "",
  } as const;
  const parent = await threads.create(input);
  const other = await threads.create(input);
  const server = createAgentforgeTools(parent, threads, { broadcast, handlers });
  const sibling = createAgentforgeTools(other, threads, { broadcast, handlers });
  tools.push(server, sibling);
  const oneShot = { kind: "worker", lifetime: "disposable" };
  const error = { result: { isError: true } };
  expect(await call(server, "spawn_agent", oneShot)).toMatchObject(error);
  expect(
    await call(server, "spawn_agent", { ...oneShot, prompt: "Test", mode: "worktree" }),
  ).toMatchObject(error);
  const disposable = parsed(await call(server, "spawn_agent", { ...oneShot, prompt: "Test" })) as {
    threadId: string;
  };
  const persistent = parsed(await call(server, "spawn_agent", { kind: "worker" })) as {
    threadId: string;
  };
  const scout = parsed(
    await call(server, "spawn_agent", { kind: "scout", lifetime: "disposable", prompt: "Check" }),
  ) as { threadId: string };
  expect(disposable).toMatchObject({
    lifetime: "disposable",
    parentThreadId: parent.id,
    agentType: "codex",
  });
  expect(persistent).toMatchObject({ lifetime: "persistent" });
  expect(scout).toMatchObject({ planMode: true, agentType: "claude-code" });
  expect((await handlers["threads.list"]()).map((t) => t.id).toSorted()).toEqual(
    [parent.id, other.id, persistent.threadId].toSorted(),
  );
  expect(await call(sibling, "close_agent", { threadId: disposable.threadId })).toMatchObject(
    error,
  );
  expect(await call(server, "close_agent", { threadId: other.id })).toMatchObject(error);
  await Promise.all(
    [disposable, persistent, scout].map(async ({ threadId }) => {
      const args = { threadId };
      const first = parsed(await call(server, "close_agent", args));
      expect(first).toMatchObject({ closed: true, status: "cancelled", threadId });
      expect(parsed(await call(server, "close_agent", args))).toEqual(first);
      expect(await call(server, "send_message", { threadId, message: "run again" })).toMatchObject(
        error,
      );
    }),
  );
  expect(await handlers["threads.listArchived"]()).toMatchObject([{ id: persistent.threadId }]);
  expect(await handlers["threads.delegations"](parent.id)).toHaveLength(3);
  expect(parsed(await call(server, "list_delegations", { activeOnly: true }))).toEqual([]);
  expect(
    parsed(await call(server, "wait_for_threads", { threadIds: [disposable.threadId] })),
  ).toMatchObject({
    finished: true,
    threads: [{ delegation: { status: "cancelled" } }],
  });
  await expect(threads.unarchive(disposable.threadId)).rejects.toThrow("Disposable");
  await threads.unarchive(persistent.threadId);
  await threads.delete(parent.id);
  expect(threadStmts.get(disposable.threadId)).toBeNull();
  expect(threadStmts.get(scout.threadId)).toBeNull();
  expect(threadStmts.get(persistent.threadId)?.parentThreadId).toBeUndefined();
});

test("a one-shot subagent can publish a file and the parent can page through it after close", async () => {
  const parent = await threads.create({
    agentType: "codex",
    mode: "local",
    planMode: false,
    projectId: "project",
    prompt: "",
  });
  const server = createAgentforgeTools(parent, threads, { broadcast, handlers });
  tools.push(server);
  const { threadId } = parsed(
    await call(server, "spawn_agent", {
      kind: "worker",
      lifetime: "disposable",
      prompt: "Return the findings",
    }),
  ) as { threadId: string };
  const child = createAgentforgeTools(threadStmts.get(threadId)!, threads, { broadcast, handlers });
  tools.push(child);
  writeFileSync(join(dir, "findings.txt"), "a".repeat(15_999) + "📍conclusion");
  const file = parsed(await call(child, "publish_artifact", { path: "findings.txt" })) as {
    id: string;
  };
  expect(await call(child, "publish_artifact", { path: "../secret" })).toMatchObject({
    result: { isError: true },
  });
  expect(parsed(await call(server, "close_agent", { threadId }))).toMatchObject({
    closed: true,
    status: "cancelled",
    artifacts: [file],
  });
  writeFileSync(join(dir, "findings.txt"), "changed");
  expect(parsed(await call(server, "list_artifacts", { threadId }))).toEqual([file]);
  expect(parsed(await call(server, "read_artifact", { id: file.id }))).toMatchObject({
    nextOffset: 15_999,
  });
  expect(
    parsed(await call(server, "read_artifact", { id: file.id, offset: 15_999 })),
  ).toMatchObject({ text: "📍conclusion", nextOffset: null });
  expect(parsed(await call(server, "list_delegations"))).toMatchObject([
    { artifacts: [file], status: "cancelled" },
  ]);
  expect(parsed(await call(server, "read_thread", { threadId }))).toMatchObject({
    artifacts: [file],
  });
  expect(parsed(await call(server, "wait_for_threads", { threadIds: [threadId] }))).toMatchObject({
    threads: [{ artifacts: [file] }],
  });
  expect(await handlers["artifacts.list"]("project")).toEqual([file]);
});

test("settles and snoozes a thread until something happens on it", async () => {
  const { id } = await threads.create({
    agentType: "claude-code",
    mode: "local",
    planMode: false,
    projectId: "project",
    prompt: "",
  });
  threadStmts.setUnread(id, true);

  expect(threads.organize(id, { pinned: true })).toMatchObject({ pinned: true, unread: true });
  expect(threads.organize(id, { settled: true })).toMatchObject({
    pinned: true,
    settledAt: expect.any(Number),
    unread: false,
  });

  threadStmts.setStatus(id, "running");
  expect(threadStmts.get(id)).not.toHaveProperty("settledAt");
  expect(() => threads.organize(id, { settled: true })).toThrow(/still working/);
  threadStmts.setStatus(id, "idle");

  expect(() => threads.organize(id, { snoozedUntil: Date.now() - 1 })).toThrow(/future/);
  const until = Date.now() + 3_600_000;
  expect(threads.organize(id, { snoozedUntil: until })).toMatchObject({ snoozedUntil: until });
  threads.wakeSnoozed();
  expect(threadStmts.get(id)).toMatchObject({ snoozedUntil: until });

  vi.spyOn(Date, "now").mockReturnValue(until);
  broadcast.mockClear();
  threads.wakeSnoozed();
  const woken = threadStmts.get(id);
  expect(woken).toMatchObject({ pinned: true, unread: true });
  expect(woken).not.toHaveProperty("snoozedUntil");
  expect(broadcast).toHaveBeenCalledWith({ thread: woken, type: "thread-updated" });
});
