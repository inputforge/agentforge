import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { ServerControl } from "./api/handlers.ts";
import { startBackend } from "./bootstrap.ts";
import { closeDb, delegationStmts, initDb, projectStmts, threadStmts } from "./db/index.ts";
import { threadSessions } from "./services/ThreadSessionManager.ts";

const agentCommand = `"${process.execPath}" "${join(import.meta.dirname, "../test/fixtures/classic-agent.mjs")}"`;

test.each(["local", "worktree"] as const)(
  "a %s thread runs ACP subagents, publishes artifacts and restores a closed worker",
  async (mode) => {
    const dir = await mkdtemp(join(tmpdir(), "af-classic-"));
    const repo = join(dir, "project");
    const dataDir = join(dir, "data");
    await mkdir(repo);
    const backend = await startBackend({ dataDir, server: {} as ServerControl });
    const run = backend.handlers;
    try {
      expect(await run["projects.prepare"](repo, false)).toBe(false);
      await run["projects.prepare"](repo, true);
      const project = await run["projects.add"](repo);
      expect(await run["remote.listBranches"](project.id)).toEqual({
        branches: [],
        hasCommits: false,
      });
      if (mode === "worktree") {
        execFileSync(
          "git",
          [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "commit",
            "--no-gpg-sign",
            "--allow-empty",
            "-qm",
            "First commit",
          ],
          { cwd: repo },
        );
        expect(await run["remote.listBranches"](project.id)).toMatchObject({ hasCommits: true });
      }
      const parent = await run["threads.create"]({
        agentType: "custom",
        customCommand: agentCommand,
        projectId: project.id,
        mode,
        planMode: false,
        prompt: "Delegate a report and a review",
      });
      await threadSessions.whenIdle(parent.id);
      const chat = await run["threads.getChat"](parent.id);
      expect(chat.lastError).toBeNull();
      expect(chat.agentforgeTools).toBe(true);
      expect(chat.userMessages.filter((m) => m.origin?.kind === "user")).toMatchObject([
        { userText: "Delegate a report and a review", seq: 1 },
      ]);
      expect(chat.messages.map((m) => m.text).toSorted()).toEqual([
        "Both deliverables verified.",
        "Received Report writer automatically.",
        "Received Reviewer automatically.",
      ]);
      for (const reply of chat.messages) {
        expect(reply.completedAt).toBeGreaterThan(0);
        expect(reply.durationMs).toBeGreaterThanOrEqual(0);
      }
      const children = await run["threads.delegations"](parent.id);
      expect(children).toHaveLength(2);
      const writer = children.find((t) => t.lifetime === "disposable")!;
      const reviewer = children.find((t) => t.lifetime === "persistent")!;
      expect(writer).toMatchObject({
        status: "completed",
        result: "Saved two report revisions.",
        archivedAt: expect.any(Number),
      });
      expect(threadSessions.isLive(writer.threadId)).toBe(false);
      expect(threadSessions.isLive(reviewer.threadId)).toBe(true);
      expect((await run["threads.list"]()).find((t) => t.id === reviewer.threadId)?.unread).toBe(
        false,
      );
      expect((await run["threads.list"]()).map((t) => t.id).toSorted()).toEqual(
        [parent.id, reviewer.threadId].toSorted(),
      );
      expect((await run["threads.getDiff"](parent.id)).files).toMatchObject([
        { path: "report.md" },
      ]);
      expect(await readFile(join(parent.cwd, "report.md"), "utf8")).toContain("Unpublished change");
      expect(threadStmts.get(writer.threadId)?.cwd).toBe(parent.cwd);
      const persistent = threadStmts.get(reviewer.threadId)!;
      expect(persistent.mode).toBe(mode);
      if (mode === "worktree") {
        expect(persistent.cwd).not.toBe(parent.cwd);
        expect(persistent.baseBranch).toBe(parent.branch);
        await expect(readFile(join(persistent.cwd, "report.md"))).rejects.toMatchObject({
          code: "ENOENT",
        });
        await expect(readFile(join(repo, "report.md"))).rejects.toMatchObject({ code: "ENOENT" });
      }
      const [file] = await run["artifacts.list"](project.id);
      expect(file).toMatchObject({ revision: 2, threadId: writer.threadId });
      expect(
        Buffer.from((await run["artifacts.read"](project.id, file.id, 1)).bytes).toString(),
      ).toContain("First published version");
      expect(await run["docs.list"](project.id)).toMatchObject([
        { title: "Review notes", authorThreadId: reviewer.threadId },
      ]);
      await run["threads.send"](reviewer.threadId, "One more question");
      await threadSessions.whenIdle(reviewer.threadId);
      expect((await run["threads.getChat"](reviewer.threadId)).messages.at(-1)?.text).toBe(
        "Follow-up received.",
      );
      expect((await run["threads.getChat"](parent.id)).userMessages).toHaveLength(3);
      expect((await run["threads.list"]()).find((t) => t.id === reviewer.threadId)?.unread).toBe(
        true,
      );
      await run["threads.send"](parent.id, "Close the reviewer");
      await threadSessions.whenIdle(parent.id);
      expect((await run["threads.getChat"](parent.id)).messages.at(-1)?.text).toBe(
        "Reviewer closed.",
      );
      expect(threadSessions.isLive(reviewer.threadId)).toBe(false);
      expect(await run["threads.listArchived"]()).toMatchObject([{ id: reviewer.threadId }]);
      expect(await run["threads.list"]()).toMatchObject([{ id: parent.id }]);
      await run["threads.unarchive"](reviewer.threadId);
      await run["threads.send"](reviewer.threadId, "Follow up after restore");
      await threadSessions.whenIdle(reviewer.threadId);
      expect(
        (await run["threads.getChat"](reviewer.threadId)).userMessages.map((m) => m.userText),
      ).toEqual(["Write notes", "One more question", "Follow up after restore"]);
      expect((await run["threads.getChat"](parent.id)).userMessages).toHaveLength(4);
      expect(await run["threads.delegations"](parent.id)).toContainEqual({
        ...reviewer,
        archivedAt: null,
      });
      // Removing the checkout should leave the project snapshots readable.
      await run["threads.delete"](parent.id);
      expect(threadStmts.get(writer.threadId)).toBeNull();
      expect(threadStmts.get(reviewer.threadId)?.parentThreadId).toBeUndefined();
      expect(
        Buffer.from((await run["artifacts.read"](project.id, file.id)).bytes).toString(),
      ).toContain("Final published version.");
    } finally {
      await backend.shutdown();
      closeDb();
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("boot recovers assignments mid-turn, keeps their prompts, and does not relaunch agents", async () => {
  const dir = await mkdtemp(join(tmpdir(), "af-recovery-"));
  const localPath = join(dir, "checkout");
  const dataDir = join(dir, "data");
  await mkdir(localPath);
  initDb(dataDir);
  projectStmts.insert.run({
    id: "example",
    name: "Example",
    localPath,
    baseBranch: "main",
    repoUrl: "",
    createdAt: 1,
  });
  const parent = {
    id: "parent",
    projectId: "example",
    title: "Parent",
    agentType: "custom",
    command: "unused",
    mode: "local",
    cwd: localPath,
    planMode: false,
    branch: null,
    baseBranch: null,
    archivedAt: null,
    initiative: null,
    assignment: null,
    sessionId: null,
    status: "idle",
    unread: false,
    createdAt: 1,
    updatedAt: 1,
  } as const;
  threadStmts.insert(parent);
  for (const lifetime of ["persistent", "disposable"] as const) {
    threadStmts.insert({
      ...parent,
      id: lifetime,
      title: lifetime,
      parentThreadId: parent.id,
      lifetime,
      status: "running",
      sessionId: "stale",
    });
    delegationStmts.start(lifetime);
    threadStmts.saveChatState(
      lifetime,
      JSON.stringify({
        status: "running",
        userMessages: [{ id: "request", seq: 1, userText: "Prepare the report" }],
        queued: [{ text: "Check the draft" }],
      }),
    );
  }
  threadStmts.insert({ ...parent, id: "ready", parentThreadId: parent.id, lifetime: "persistent" });
  closeDb();

  const backend = await startBackend({ dataDir, server: {} as ServerControl });
  const run = backend.handlers;
  try {
    expect(threadSessions.liveThreadIds()).toEqual([]);
    expect((await run["threads.list"]()).map((t) => t.id).toSorted()).toEqual([
      "parent",
      "persistent",
      "ready",
    ]);
    expect(await run["threads.listArchived"]()).toEqual([]);
    const children = await run["threads.delegations"](parent.id);
    expect(children.find((t) => t.threadId === "ready")).toMatchObject({
      status: "created",
      finishedAt: null,
    });
    for (const lifetime of ["persistent", "disposable"] as const) {
      expect(children.find((t) => t.threadId === lifetime)).toMatchObject({
        status: "interrupted",
        finishedAt: expect.any(Number),
        archivedAt: lifetime === "disposable" ? expect.any(Number) : null,
      });
      expect(threadSessions.getChat(lifetime)).toMatchObject({
        status: "idle",
        lastError: expect.stringContaining("Interrupted"),
        queued: [],
        userMessages: [{ userText: "Prepare the report" }],
      });
    }
    expect(threadStmts.get("disposable")?.sessionId).toBeNull();
    await expect(run["threads.unarchive"]("disposable")).rejects.toThrow("cannot be restored");
    await run["threads.delete"](parent.id);
    expect(threadStmts.get("disposable")).toBeFalsy();
    expect(threadStmts.get("persistent")?.parentThreadId).toBeUndefined();
  } finally {
    await backend.shutdown();
    closeDb();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the parent can close an unresponsive persistent worker before its ACP handshake", async () => {
  const dir = await mkdtemp(join(tmpdir(), "af-close-"));
  const repo = join(dir, "project");
  await mkdir(repo);
  const backend = await startBackend({ dataDir: join(dir, "data"), server: {} as ServerControl });
  const run = backend.handlers;
  try {
    await run["projects.prepare"](repo, true);
    const project = await run["projects.add"](repo);
    const input = {
      agentType: "custom",
      projectId: project.id,
      mode: "local",
      planMode: false,
    } as const;
    const source = await run["threads.create"]({
      ...input,
      customCommand: agentCommand + " --stall",
      prompt: "",
      title: "Unresponsive provider",
    });
    const parent = await run["threads.create"]({
      ...input,
      customCommand: agentCommand,
      prompt: "Close during startup",
    });
    await threadSessions.whenIdle(parent.id);
    const chat = await run["threads.getChat"](parent.id);
    expect(chat.lastError).toBeNull();
    expect(chat.messages.map((m) => m.text)).toEqual([
      "Cancelled during startup.",
      "Cancellation acknowledged.",
    ]);
    const children = await run["threads.delegations"](parent.id);
    expect(children).toMatchObject([
      {
        title: "Prepare notes",
        lifetime: "persistent",
        status: "cancelled",
        archivedAt: expect.any(Number),
      },
    ]);
    expect(threadSessions.isLive(children[0].threadId)).toBe(false);
    expect(threadSessions.isLive(source.id)).toBe(false);
  } finally {
    await backend.shutdown();
    closeDb();
    await rm(dir, { recursive: true, force: true });
  }
});

test.each(["local", "worktree"] as const)(
  "a %s thread gets a written title and moves to another project",
  async (mode) => {
    const dir = await mkdtemp(join(tmpdir(), "af-move-"));
    const backend = await startBackend({
      dataDir: join(dir, "data"),
      server: {} as ServerControl,
    });
    const run = backend.handlers;
    const commit = (cwd: string) =>
      execFileSync(
        "git",
        ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q"].concat(
          "--no-gpg-sign",
          "--allow-empty",
          "-mx",
        ),
        { cwd },
      );
    try {
      const add = async (name: string) => {
        const path = join(dir, name);
        await mkdir(path);
        await run["projects.prepare"](path, true);
        commit(path);
        return run["projects.add"](path);
      };
      const from = await add("from");
      const to = await add("to");
      const thread = await run["threads.create"]({
        agentType: "custom",
        customCommand: agentCommand,
        mode,
        planMode: false,
        projectId: from.id,
        prompt: "Look into it",
      });
      await threadSessions.whenIdle(thread.id);

      expect(await run["threads.regenerateTitle"](thread.id)).toMatchObject({
        title: "Report and review work",
      });
      expect((await run["threads.getChat"](thread.id)).userMessages).toHaveLength(1);

      if (mode === "worktree") {
        const draft = join(thread.cwd, "draft.md");
        await writeFile(draft, "unsaved");
        await expect(run["threads.moveToProject"](thread.id, to.id)).rejects.toThrow(/Commit/);
        await rm(draft);
      }
      await expect(run["threads.moveToProject"](thread.id, from.id)).rejects.toThrow(/already/);

      const moved = await run["threads.moveToProject"](thread.id, to.id);
      expect(moved).toMatchObject({ mode, projectId: to.id });
      if (mode === "worktree") {
        expect(moved.cwd).toContain(join(to.localPath, ".agentforge/worktrees"));
        await expect(access(thread.cwd)).rejects.toMatchObject({ code: "ENOENT" });
        const kept = execFileSync("git", ["branch", "--list", thread.branch!], {
          cwd: from.localPath,
          encoding: "utf8",
        });
        expect(kept).toContain(thread.branch);
      } else {
        expect(moved.cwd).toBe(to.localPath);
      }

      await run["threads.send"](thread.id, "Carry on");
      await threadSessions.whenIdle(thread.id);
      const chat = await run["threads.getChat"](thread.id);
      expect(chat.lastError).toBeNull();
      expect(chat.userMessages.map((m) => m.userText)).toEqual(["Look into it", "Carry on"]);
    } finally {
      await backend.shutdown();
      closeDb();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
