import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, vi } from "vitest";

import { delegationStmts, closeDb, initDb, projectStmts, threadStmts } from "../db/index.ts";
import { AcpConnection } from "./acpConnection.ts";
import { discoverConfig } from "./agentConfig.ts";
import { resolveAntigravityPath } from "./antigravityExecutable.ts";
import { ThreadService } from "./ThreadService.ts";
import { threadSessions } from "./ThreadSessionManager.ts";

vi.mock("./GitWatcher.ts", () => ({
  gitWatcher: { unwatchThread: () => undefined, watchThread: () => undefined },
}));

test("honors worktree checkout choices for plans and coordinators and restores only usable checkouts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agentforge-thread-worktree-"));
  const service = new ThreadService(() => undefined, "/nonexistent/system");
  const send = vi.spyOn(threadSessions, "send").mockResolvedValue("started");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();

  try {
    git("init", "-q", "-b", "main");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--no-gpg-sign",
      "--allow-empty",
      "-qm",
      "Initial",
    );
    const commit = git("rev-parse", "HEAD");
    git("update-ref", "refs/remotes/origin/main", commit);
    initDb(dir);
    projectStmts.insert.run({
      baseBranch: "main",
      createdAt: 1,
      id: "project",
      localPath: dir,
      name: "Example",
      repoUrl: "",
    });

    const base = { agentType: "claude-code", projectId: "project" } as const;
    const plan = await service.create({
      ...base,
      mode: "worktree",
      planMode: true,
      prompt: "",
      baseBranch: "origin/main",
    });
    expect(plan).toMatchObject({
      mode: "worktree",
      planMode: true,
      baseBranch: "refs/remotes/origin/main",
    });
    const coordinator = await service.create({
      ...base,
      mode: "worktree",
      planMode: false,
      coordinator: true,
      prompt: "Coordinate",
      baseBranch: commit,
    });
    expect(coordinator).toMatchObject({
      mode: "worktree",
      baseBranch: commit,
      initiative: { goal: "Coordinate" },
    });

    const local = await service.create({ ...base, mode: "local", planMode: false, prompt: "" });
    await expect(
      service.create({
        ...base,
        mode: "local",
        planMode: false,
        coordinator: true,
        prompt: "Another goal",
      }),
    ).rejects.toThrow("already has an active coordinator");
    expect(() => service.startInitiative(local.id, "Another goal")).toThrow(
      "already has an active coordinator",
    );
    await writeFile(join(dir, "untracked.txt"), "uncopied");
    const moved = await service.moveToWorktree(local.id, {
      startPoint: commit,
      carryChanges: false,
    });
    expect(moved).toMatchObject({ baseBranch: commit, mode: "worktree" });
    await expect(readFile(join(moved.cwd, "untracked.txt"))).rejects.toMatchObject({
      code: "ENOENT",
    });

    await service.archive(plan.id);
    git("worktree", "remove", plan.cwd);
    await mkdir(plan.cwd);
    await expect(service.unarchive(plan.id)).rejects.toThrow("different checkout");
    expect(threadStmts.get(plan.id)?.archivedAt).not.toBeNull();
    await rm(plan.cwd, { recursive: true });
    await expect(service.unarchive(plan.id)).resolves.toMatchObject({ archivedAt: null });
    await service.archive(coordinator.id);
    expect(service.startInitiative(local.id, "Another goal").initiative?.goal).toBe("Another goal");
    await expect(service.unarchive(coordinator.id)).rejects.toThrow(
      "already has an active coordinator",
    );
    expect(threadStmts.get(coordinator.id)?.archivedAt).not.toBeNull();
  } finally {
    send.mockRestore();
    closeDb();
    await rm(dir, { force: true, recursive: true });
  }
});

const fakeAgent = `
const { createInterface } = require("node:readline");
const { appendFileSync, existsSync } = require("node:fs");
const current = { model: "small", effort: "low", mode: "auto" };
// Like Claude: only the large model reasons at "high".
const efforts = () => current.model === "large" ? ["low", "high"] : ["low"];
const config = () => [
  { category: "mode", id: "mode", name: "Mode", type: "select", currentValue: current.mode,
    options: [{ name: "Auto", value: "auto" }, { name: "Plan", value: "plan" }] },
  { category: "thought_level", id: "effort", name: "Effort", type: "select",
    currentValue: current.effort, options: efforts().map(value => ({ name: value, value })) },
  { category: "model", id: "model", name: "Model", type: "select", currentValue: current.model,
    options: [{ name: "Small", value: "small" }, { name: "Large", value: "large" }] },
  { id: "persona", name: "Persona", type: "select", currentValue: "x",
    options: [{ name: "X", value: "x" }] },
];
async function handle({ id, method, params }) {
  switch (method) {
    case "initialize":
      return { protocolVersion: 1, agentCapabilities: {
        sessionCapabilities: { options: {} }, promptCapabilities: { image: true },
      }, _meta: { steering: { supported: true } } };
    case "session/new":
      console.log(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: {
        sessionId: "fake", update: { sessionUpdate: "available_commands_update",
          availableCommands: [{ name: "compact", description: "Compact context" }] },
      } }));
      return { sessionId: "fake", configOptions: config() };
    case "session/options":
      return { sessionId: "fake", configOptions: config() };
    case "session/set_config_option":
      current[params.configId] = params.value;
      if (!efforts().includes(current.effort)) current.effort = "low";
      return { configOptions: config() };
    case "session/prompt":
      appendFileSync("prompts.jsonl", JSON.stringify({ ...current, prompt: params.prompt }) + "\\n");
      while (!existsSync("release")) await new Promise(resolve => setTimeout(resolve, 5));
      return { stopReason: "end_turn" };
    case "_session/steering":
      return { outcome: params.prompt[0].text.includes("threadId: sender-test)]\\n\\nAccepted update") ? "injected" : "promptRequired" };
    default:
      throw Error(method);
  }
}
createInterface({ input: process.stdin }).on("line", async line => {
  const request = JSON.parse(line);
  const result = await handle(request);
  console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
});
`;

test("applies the chosen settings before each prompt and keeps attachments with queued turns", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agentforge-composer-"));
  const script = join(dir, "fake-agent.cjs");
  const textFile = join(dir, "notes #1.txt");
  const image = join(dir, "reference.png");
  const command = `"${process.execPath}" "${script}"`;
  const service = new ThreadService(() => undefined, "/nonexistent/system");
  let threadId: string | undefined;
  try {
    await Promise.all([
      writeFile(script, fakeAgent),
      writeFile(textFile, "notes"),
      writeFile(image, Buffer.from([137, 80, 78, 71])),
    ]);
    // Model first, plan left out of the mode, the uncategorised persona dropped.
    expect(await discoverConfig(dir, "custom", command)).toEqual([
      {
        category: "model",
        choices: [
          { id: "small", name: "Small" },
          { id: "large", name: "Large" },
        ],
        current: "small",
        id: "model",
        name: "Model",
      },
      {
        category: "thought_level",
        choices: [{ id: "low", name: "low" }],
        current: "low",
        id: "effort",
        name: "Effort",
      },
      {
        category: "mode",
        choices: [{ id: "auto", name: "Auto" }],
        current: "auto",
        id: "mode",
        name: "Mode",
      },
    ]);

    initDb(dir);
    projectStmts.insert.run({
      id: "project",
      name: "Example",
      localPath: dir,
      baseBranch: "main",
      repoUrl: "",
      createdAt: 0,
    });
    const thread = await service.create({
      agentType: "custom",
      customCommand: command,
      projectId: "project",
      mode: "local",
      planMode: false,
      prompt: '[Message from AgentForge thread "Fake sender" (threadId: fake)]\n\nUser text',
      config: { effort: "high", model: "large" },
      attachments: [{ name: "notes #1.txt", path: textFile }],
    });
    threadId = thread.id;
    await expect.poll(() => threadSessions.getChat(thread.id).status).toBe("running");
    const sender = { id: "sender-test", title: "Researcher" };
    await expect(
      service.sendCrossThreadMessage(thread.id, sender, "Accepted update"),
    ).resolves.toBe("steered");
    await expect(
      service.sendCrossThreadMessage(thread.id, sender, "Declined update"),
    ).rejects.toThrow("could not accept steering");
    expect(threadSessions.getChat(thread.id).queued).toEqual([]);
    await service.send(thread.id, "", "queued-client", {
      config: { model: "small" },
      attachments: [{ name: "reference.png", path: image }],
    });
    expect(threadSessions.getChat(thread.id).queued).toEqual([
      { text: "reference.png", origin: { kind: "user" } },
    ]);
    service.startInitiative(thread.id, "Choose an output format");
    const decision = service.setInitiativeDecision(thread.id, {
      question: "Which format?",
      options: [{ label: "JSON" }, { label: "CSV" }],
    }).initiative!.decision!;
    const response = { decisionId: decision.id, kind: "custom", question: decision.question };
    await service.answerDecision(thread.id, decision.id, { text: "  Plain text  " });
    expect(threadSessions.getChat(thread.id).queuedDecisionIds).toEqual([decision.id]);
    expect(threadStmts.get(thread.id)?.initiative?.decision?.id).toBe(decision.id);
    await expect(service.answerDecision(thread.id, decision.id, { optionId: "1" })).rejects.toThrow(
      "already queued",
    );
    await writeFile(join(dir, "release"), "");
    await threadSessions.whenIdle(thread.id);
    expect(threadStmts.get(thread.id)?.initiative?.decision).toBeNull();
    expect(threadSessions.getChat(thread.id).queuedDecisionIds).toBeUndefined();

    const prompts = (await readFile(join(dir, "prompts.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(prompts).toMatchObject([
      {
        effort: "high",
        model: "large",
        prompt: [
          {
            type: "text",
            text: '[Message from AgentForge thread "Fake sender" (threadId: fake)]\n\nUser text',
          },
          { type: "resource_link", name: "notes #1.txt", uri: pathToFileURL(textFile).href },
        ],
      },
      {
        effort: "low",
        model: "small",
        prompt: [
          { type: "text", text: "Please review the attached files." },
          { type: "image", mimeType: "image/png", data: "iVBORw==" },
        ],
      },
      {
        prompt: [
          {
            type: "text",
            text: expect.stringContaining("\n\nPlain text"),
          },
        ],
      },
    ]);
    expect(JSON.parse(prompts[2].prompt[0].text.split("\n")[1])).toEqual(response);
    expect(threadSessions.getChat(thread.id)).toMatchObject({
      // The small model has no "high", so that preference is dropped, not kept for later.
      preferredConfig: { model: "small" },
      queued: [],
      userMessages: [
        {
          attachments: ["notes #1.txt"],
          userText: '[Message from AgentForge thread "Fake sender" (threadId: fake)]\n\nUser text',
          origin: { kind: "user" },
        },
        { userText: "Accepted update", origin: { kind: "agent", action: "message", sender } },
        { attachments: ["reference.png"], clientId: "queued-client", userText: "" },
        { decisionResponse: response, userText: "Plain text" },
      ],
    });
  } finally {
    if (threadId) {
      await threadSessions.discard(threadId);
    }
    closeDb();
    await rm(dir, { recursive: true, force: true });
  }
});

test("compacts before the cache cutoff and drains queued prompts when compaction fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agentforge-compaction-"));
  const script = join(dir, "fake-agent.cjs");
  const service = new ThreadService(() => undefined, "/nonexistent/system");
  let rejectCompaction!: (error: Error) => void;
  let finishFollowup!: () => void;
  const compaction = new Promise<never>((_resolve, reject) => {
    rejectCompaction = reject;
  });
  const followup = new Promise<{ stopReason: "end_turn" }>((resolve) => {
    finishFollowup = () => resolve({ stopReason: "end_turn" });
  });
  const prompt = vi.spyOn(AcpConnection.prototype, "prompt");
  const steer = vi.spyOn(AcpConnection.prototype, "steer");
  let threadId: string | undefined;
  try {
    vi.stubEnv("AGENTFORGE_IDLE_COMPACT_MINUTES", "4");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    prompt.mockResolvedValueOnce({ stopReason: "end_turn" });
    prompt.mockReturnValueOnce(compaction);
    prompt.mockReturnValueOnce(followup);
    await writeFile(script, fakeAgent);
    initDb(dir);
    projectStmts.insert.run({
      id: "project",
      name: "Example",
      localPath: dir,
      baseBranch: "main",
      repoUrl: "",
      createdAt: 0,
    });
    const thread = await service.create({
      agentType: "custom",
      customCommand: `"${process.execPath}" "${script}"`,
      projectId: "project",
      mode: "local",
      planMode: false,
      prompt: "",
    });
    threadId = thread.id;
    await service.send(thread.id, "First", "first");
    await threadSessions.whenIdle(thread.id);
    await vi.advanceTimersByTimeAsync(239_999);
    expect(prompt).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(prompt).toHaveBeenNthCalledWith(2, {
      sessionId: "fake",
      prompt: [{ type: "text", text: "/compact" }],
    });
    expect(threadStmts.get(thread.id)?.status).toBe("idle");
    expect(
      threadSessions.getChat(thread.id).userMessages.map((message) => message.userText),
    ).toEqual(["First"]);

    await service.send(thread.id, "Follow up", "followup", { delivery: "steer" });
    expect(steer).not.toHaveBeenCalled();
    expect(threadSessions.getChat(thread.id).queued).toEqual([
      { text: "Follow up", origin: { kind: "user" } },
    ]);
    rejectCompaction(new Error("Compaction unavailable"));
    await vi.advanceTimersByTimeAsync(0);
    expect(prompt).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(270_000);
    finishFollowup();
    await threadSessions.whenIdle(thread.id);
    await vi.advanceTimersByTimeAsync(240_000);
    expect(prompt).toHaveBeenCalledTimes(3);
    expect(threadSessions.getChat(thread.id)).toMatchObject({
      lastError: null,
      status: "completed",
    });
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (threadId) {
      await threadSessions.discard(threadId);
    }
    closeDb();
    await rm(dir, { recursive: true, force: true });
  }
});

test.skipIf(process.platform === "win32")(
  "launches Antigravity for settings and prompts and resumes the same session after restart",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentforge-antigravity-"));
    const executable = join(dir, "agy");
    const service = new ThreadService(() => undefined, "/nonexistent/system");
    let threadId: string | undefined;
    try {
      await writeFile(
        executable,
        `#!/usr/bin/env node
const { realpathSync } = require("node:fs");
const { createInterface } = require("node:readline");
if (process.argv[2] !== "acp" || process.argv.length !== 3) process.exit(2);

const configOptions = [{
  category: "model", id: "model", name: "Model", type: "select",
  currentValue: "gemini", options: [{ name: "Gemini", value: "gemini" }],
}];
let sessionId;
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  let result;
  switch (method) {
    case "initialize":
      result = { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } };
      break;
    case "session/new":
    case "session/resume":
      if (realpathSync(params.cwd) !== process.cwd()) process.exit(3);
      sessionId = method === "session/new" ? String(process.pid) : params.sessionId;
      result = method === "session/new" ? { configOptions, sessionId } : { configOptions };
      break;
    case "session/prompt":
      if (params.sessionId !== sessionId) process.exit(4);
      result = { stopReason: "end_turn" };
      break;
    default:
      process.exit(5);
  }
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
});
`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", [dir, dirname(process.execPath)].join(delimiter));
      vi.stubEnv("ANTIGRAVITY_PATH", undefined);
      expect(resolveAntigravityPath()).toBe(executable);
      await expect(discoverConfig(dir, "antigravity")).resolves.toMatchObject([
        { id: "model", choices: [{ id: "gemini", name: "Gemini" }] },
      ]);

      vi.stubEnv("ANTIGRAVITY_PATH", join(dir, "missing"));
      expect(resolveAntigravityPath()).toBeNull();
      vi.stubEnv("ANTIGRAVITY_PATH", executable);
      vi.stubEnv("PATH", dirname(process.execPath));
      initDb(dir);
      projectStmts.insert.run({
        baseBranch: "main",
        createdAt: 0,
        id: "project",
        localPath: dir,
        name: "Example",
        repoUrl: "",
      });
      const thread = await service.create({
        agentType: "antigravity",
        mode: "local",
        planMode: false,
        projectId: "project",
        prompt: "",
      });
      threadId = thread.id;
      expect(thread.command).toBe("agy acp");
      await service.send(thread.id, "First prompt");
      await threadSessions.whenIdle(thread.id);
      const sessionId = threadStmts.get(thread.id)?.sessionId;
      expect(sessionId).toBeTruthy();

      await service.restart(thread.id);
      await service.send(thread.id, "Follow-up prompt");
      await threadSessions.whenIdle(thread.id);
      expect(threadStmts.get(thread.id)?.sessionId).toBe(sessionId);
      expect(threadSessions.getChat(thread.id)).toMatchObject({
        lastError: null,
        status: "completed",
        userMessages: [{ userText: "First prompt" }, { userText: "Follow-up prompt" }],
      });
    } finally {
      vi.unstubAllEnvs();
      if (threadId) await threadSessions.discard(threadId);
      closeDb();
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("a delegated turn wakes its parent once and keeps its outcome across follow-ups", async () => {
  const dir = await mkdtemp(join(tmpdir(), "af-delegation-"));
  const script = join(dir, "agent.cjs");
  const service = new ThreadService(() => undefined, dir);
  const ids: string[] = [];
  try {
    await writeFile(script, fakeAgent);
    initDb(dir);
    projectStmts.insert.run({
      id: "project",
      name: "Example",
      localPath: dir,
      baseBranch: "main",
      repoUrl: "",
      createdAt: 0,
    });
    const input = {
      agentType: "custom",
      customCommand: `"${process.execPath}" "${script}"`,
      projectId: "project",
      mode: "local",
      planMode: false,
      prompt: "",
    } as const;
    const parent = await service.create(input);
    ids.push(parent.id);
    const child = await service.create(input, undefined, {
      kind: "agent",
      action: "delegation",
      sender: { id: parent.id, title: parent.title },
    });
    ids.push(child.id);
    expect(delegationStmts.get(child.id)?.status).toBe("created");
    await service.sendCrossThreadMessage(child.id, parent, "Investigate");
    expect(threadSessions.getChat(child.id).agentforgeTools).toBe(false);
    expect(threadSessions.getChat(child.id).userMessages).toMatchObject([
      { userText: "Investigate", origin: { action: "delegation", sender: { id: parent.id } } },
    ]);
    expect(delegationStmts.get(child.id)?.status).toBe("running");
    await writeFile(join(dir, "release"), "");
    await expect.poll(() => threadSessions.getChat(parent.id).userMessages.length).toBe(1);
    expect(threadSessions.getChat(parent.id).userMessages[0].origin).toMatchObject({
      action: "result",
      sender: { id: child.id },
      outcome: "completed",
    });
    const record = delegationStmts.get(child.id);
    expect(record).toMatchObject({
      status: "completed",
      parentId: parent.id,
      finishedAt: expect.any(Number),
    });
    await service.sendCrossThreadMessage(child.id, parent, "One more question");
    await threadSessions.whenIdle(child.id);
    expect(delegationStmts.get(child.id)).toEqual(record);
    expect(threadSessions.getChat(parent.id).userMessages).toHaveLength(1);

    // The owner closes the child while restart is waiting for the old process to exit.
    const restarting = service.restart(child.id);
    await Promise.all([
      service.closeAgent(parent.id, child.id),
      expect(restarting).rejects.toThrow("closed"),
    ]);
    expect(threadSessions.isLive(child.id)).toBe(false);
    expect(threadStmts.get(child.id)?.archivedAt).toEqual(expect.any(Number));
    expect(delegationStmts.get(child.id)).toEqual(record);
    expect(threadSessions.getChat(parent.id).userMessages).toHaveLength(1);
  } finally {
    await Promise.all(ids.map((id) => threadSessions.stop(id)));
    closeDb();
    await rm(dir, { recursive: true, force: true });
  }
});

test.each(["complete", "close", "startup", "failed", "parent archived", "shutdown"] as const)(
  "disposable subagent %s releases its ACP process and settles exactly once",
  async (scenario) => {
    const dir = await mkdtemp(join(tmpdir(), "af-disposable-"));
    const script = join(dir, "agent.cjs");
    const service = new ThreadService(() => undefined, dir);
    const ids: string[] = [];
    try {
      await writeFile(script, fakeAgent);
      initDb(dir);
      projectStmts.insert.run({
        id: "project",
        name: "Example",
        localPath: dir,
        baseBranch: "main",
        repoUrl: "",
        createdAt: 0,
      });
      const input = {
        agentType: "custom",
        customCommand: `"${process.execPath}" "${script}"`,
        projectId: "project",
        mode: "local",
        planMode: false,
        prompt: "",
      } as const;
      const parent = await service.create(input);
      ids.push(parent.id);
      const child = await service.create(
        {
          ...input,
          prompt: "Check files",
          ...(scenario === "failed" && {
            customCommand: `"${process.execPath}" "${dir}/missing.cjs"`,
          }),
        },
        undefined,
        {
          kind: "agent",
          action: "delegation",
          lifetime: "disposable",
          sender: { id: parent.id, title: parent.title },
        },
      );
      ids.push(child.id);
      let idle = false;
      const wait = threadSessions.whenIdle(child.id).then(() => {
        idle = true;
      });
      if (scenario === "startup") {
        await service.closeAgent(parent.id, child.id);
      } else if (scenario !== "failed") {
        await expect.poll(() => threadSessions.getChat(child.id).sessionId).toBeTruthy();
        await expect(service.restart(child.id)).rejects.toThrow("cannot be restarted");
        expect(idle).toBe(false);
        if (scenario === "close") await service.closeAgent(parent.id, child.id);
        if (scenario === "parent archived") {
          await service.archive(parent.id);
          await service.unarchive(parent.id);
        }
        if (scenario === "shutdown") await threadSessions.shutdown(2500);
      }
      await writeFile(join(dir, "release"), "");
      await wait;
      await threadSessions.whenIdle(parent.id);
      const outcome =
        scenario === "failed"
          ? "failed"
          : scenario === "complete"
            ? "completed"
            : scenario === "shutdown"
              ? "interrupted"
              : "cancelled";
      expect(threadSessions.isLive(child.id)).toBe(false);
      expect(threadSessions.getChat(child.id).userMessages).toMatchObject([
        { userText: "Check files", origin: { kind: "agent", action: "delegation" } },
      ]);
      expect(threadStmts.get(child.id)).toMatchObject({
        archivedAt: expect.any(Number),
        sessionId: null,
        unread: false,
      });
      expect(delegationStmts.get(child.id)).toMatchObject({
        lifetime: "disposable",
        status: outcome,
      });
      await service.closeAgent(parent.id, child.id);
      if (scenario === "parent archived" || scenario === "shutdown") {
        expect(threadSessions.isLive(parent.id)).toBe(false);
        expect(threadSessions.getChat(parent.id).userMessages).toEqual([]);
      } else {
        expect(threadSessions.getChat(parent.id).userMessages).toMatchObject([
          { origin: { action: "result", outcome, sender: { id: child.id } } },
        ]);
      }
      expect(threadStmts.listArchived()).toEqual([]);
    } finally {
      await Promise.all(ids.map((id) => threadSessions.discard(id)));
      closeDb();
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("a failed provider launch keeps the first request, including attachment names, after reopening", async () => {
  const dir = await mkdtemp(join(tmpdir(), "af-unavailable-"));
  const service = new ThreadService(() => undefined, dir);
  initDb(dir);
  try {
    projectStmts.insert.run({
      id: "project",
      name: "Example",
      localPath: dir,
      baseBranch: "main",
      repoUrl: "",
      createdAt: 1,
    });
    const path = join(dir, "notes.txt");
    await writeFile(path, "Local notes");
    const input = {
      agentType: "custom",
      customCommand: '"' + join(dir, "unavailable") + '"',
      projectId: "project",
      mode: "local",
      planMode: false,
    } as const;
    const thread = await service.create({
      ...input,
      prompt: "Review these notes",
      attachments: [{ name: "notes.txt", path }],
    });
    await threadSessions.whenIdle(thread.id);
    expect(threadStmts.get(thread.id)?.status).toBe("error");
    await threadSessions.discard(thread.id);
    expect(threadSessions.getChat(thread.id)).toMatchObject({
      status: "failed",
      lastError: expect.any(String),
      userMessages: [
        {
          seq: 1,
          origin: { kind: "user" },
          userText: "Review these notes",
          attachments: ["notes.txt"],
        },
      ],
    });
    expect(threadStmts.loadChatState(thread.id)).not.toContain(path);
    const empty = await service.create({ ...input, prompt: "" });
    await expect(service.send(empty.id, "Investigate the build. Report back.")).rejects.toThrow();
    expect(threadStmts.get(empty.id)?.title).toBe("Investigate the build.");
    expect(threadSessions.getChat(empty.id).userMessages).toHaveLength(1);
  } finally {
    closeDb();
    await rm(dir, { recursive: true, force: true });
  }
});
