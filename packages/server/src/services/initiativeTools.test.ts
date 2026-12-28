import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import type { CreateThreadInput } from "@agentforge/common/rpc";
import { closeDb, initDb, projectStmts, taskStmts, threadStmts } from "../db/index.ts";
import { createHandlers, type ServerControl } from "../api/handlers.ts";
import { createAgentforgeTools } from "./agentforgeTools.ts";
import {
  listInitiativeActivity,
  pendingInitiativeHandoffs,
  recordInitiativeActivity,
} from "./initiativeActivity.ts";
import { projectDocs } from "./ProjectDocService.ts";
import { ProjectService } from "./ProjectService.ts";
import { taskService } from "./TaskService.ts";
import { ThreadService } from "./ThreadService.ts";
import { threadSessions, type AgentTools } from "./ThreadSessionManager.ts";

vi.mock("./GitWatcher.ts", () => ({
  gitWatcher: { watchThread: () => undefined, unwatchThread: () => undefined },
}));

function call(tools: AgentTools, name: string, args: Record<string, unknown>) {
  return request(tools, "tools/call", { arguments: args, name });
}

function request(tools: AgentTools, method: string, params: Record<string, unknown> = {}) {
  return tools.handler({
    clientCapabilities: {},
    clientInfo: undefined,
    envelopeMeta: undefined,
    method,
    notify: async () => undefined,
    params: {
      ...params,
      _meta: {
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      },
    },
    protocolVersion: "2026-07-28",
    requestId: method,
    serverId: tools.name,
    signal: new AbortController().signal,
  });
}

test("starts and reviews an initiative through chat tools", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agentforge-initiative-"));
  const broadcast = vi.fn();
  const send = vi.spyOn(threadSessions, "send").mockResolvedValue("started");
  const threads = new ThreadService(broadcast, "/nonexistent/system");
  const handlers = createHandlers({
    projects: new ProjectService(broadcast),
    server: {} as ServerControl,
    threads,
  });
  const servers: AgentTools[] = [];
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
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
        "Initial",
      ],
      { cwd: dir },
    );
    initDb(dir);
    projectStmts.insert.run({
      baseBranch: "main",
      createdAt: 1,
      id: "project",
      localPath: dir,
      name: "Example",
      repoUrl: "",
    });
    const input = {
      agentType: "claude-code",
      mode: "local",
      planMode: false,
      projectId: "project",
      prompt: "",
    } satisfies CreateThreadInput;
    const coordinator = await threads.create(input);
    const tools = createAgentforgeTools(coordinator, threads, { broadcast, handlers });
    servers.push(tools);
    const listed = await request(tools, "tools/list");
    if (!("result" in listed)) throw new Error("tools/list failed");
    const registered = listed.result as { tools: { name: string; inputSchema: unknown }[] };
    expect(registered.tools.find(({ name }) => name === "spawn_agent")?.inputSchema).toMatchObject({
      type: "object",
      oneOf: expect.any(Array),
    });
    expect(registered.tools).toHaveLength(33);
    const removed = [
      "create_thread",
      "spawn_research_agent",
      "spawn_verifier",
      "list_initiative_handoffs",
    ];
    expect(registered.tools.filter(({ name }) => removed.includes(name))).toEqual([]);
    expect(await call(tools, "spawn_agent", { kind: "triager" })).toMatchObject({
      result: { isError: true },
    });

    expect(await call(tools, "start_initiative", { goal: "Build issue import" })).toMatchObject({
      result: { content: [{ text: expect.stringContaining("Build issue import") }] },
    });
    expect(broadcast).toHaveBeenLastCalledWith({
      thread: expect.objectContaining({
        id: coordinator.id,
        initiative: { decision: null, goal: "Build issue import" },
      }),
      type: "thread-updated",
    });
    const other = await threads.create(input);
    const foreignTask = taskService.create(other.id, { source: "user", title: "Other work" });
    const milestone = taskService.create(coordinator.id, {
      source: "agent",
      title: "Import issues",
    });

    const dispatch = { kind: "worker", prompt: "Implement import", title: "Issue importer" };
    expect(await call(tools, "spawn_agent", dispatch)).toMatchObject({
      result: { isError: true },
    });
    expect(await call(tools, "spawn_agent", { ...dispatch, taskId: foreignTask.id })).toMatchObject(
      {
        result: { isError: true },
      },
    );
    expect(threadStmts.list()).toHaveLength(2);
    expect(await call(tools, "spawn_agent", { ...dispatch, taskId: milestone.id })).toMatchObject({
      result: { content: expect.any(Array) },
    });
    const worker = threadStmts
      .list()
      .find((row) => row.assignment?.coordinatorId === coordinator.id)!;
    expect(worker).toMatchObject({
      assignment: {
        brief: dispatch.prompt,
        coordinatorId: coordinator.id,
        report: null,
        taskId: milestone.id,
      },
      mode: "worktree",
    });
    const coordinatorSender = { id: coordinator.id, title: threadStmts.get(coordinator.id)!.title };
    const delegation = { kind: "agent", action: "delegation", sender: coordinatorSender };
    expect(send).toHaveBeenCalledWith(worker, dispatch.prompt, undefined, {
      attachments: [],
      config: undefined,
      origin: { ...delegation, lifetime: "persistent" },
    });

    const workerTools = createAgentforgeTools(worker, threads, { broadcast, handlers });
    servers.push(workerTools);
    send.mockResolvedValueOnce("steered");
    expect(
      await call(workerTools, "send_message", {
        threadId: coordinator.id,
        message: "Ready to review.",
      }),
    ).toMatchObject({
      result: { content: [{ text: expect.stringContaining('"delivery": "steered"') }] },
    });
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: coordinator.id }),
      "Ready to review.",
      undefined,
      {
        delivery: "steer-only",
        origin: {
          kind: "agent",
          action: "message",
          sender: { id: worker.id, title: worker.title },
        },
      },
    );
    expect(
      await call(tools, "spawn_agent", { kind: "scout", prompt: "Find the label format" }),
    ).toMatchObject({
      result: { content: [{ text: expect.stringContaining('"planMode": true') }] },
    });
    const research = threadStmts.list().find((thread) => thread.planMode);
    expect(research).toMatchObject({
      agentType: "claude-code",
      assignment: null,
      mode: "local",
      projectId: coordinator.projectId,
      title: "Find the label format",
    });
    expect(send).toHaveBeenLastCalledWith(
      research,
      expect.stringContaining("Find the label format"),
      undefined,
      { attachments: [], config: undefined, origin: delegation },
    );
    expect(taskStmts.listByThread(coordinator.id)).toHaveLength(1);
    const goal = "Import open issues only";
    const decision = {
      question: "Which repository should supply the default labels?",
      options: [{ label: "Current project" }, { label: "Shared defaults" }],
    };
    const report = { status: "ready", summary: "Imported issues and verified duplicate handling." };
    await call(tools, "set_initiative_goal", { goal });
    expect(await call(tools, "set_initiative_decision", { decision })).toMatchObject({
      result: { content: [{ text: expect.stringContaining(decision.question) }] },
    });
    const pendingDecision = threadStmts.get(coordinator.id)!.initiative!.decision!;
    await expect(
      threads.answerDecision(coordinator.id, "older-decision", { optionId: "1" }),
    ).rejects.toThrow("no longer open");
    await expect(
      threads.answerDecision(coordinator.id, pendingDecision.id, { optionId: "unknown" }),
    ).rejects.toThrow("no longer available");
    await threads.answerDecision(coordinator.id, pendingDecision.id, { optionId: "2" });
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: coordinator.id }),
      "Shared defaults",
      undefined,
      {
        decisionResponse: {
          decisionId: pendingDecision.id,
          question: decision.question,
          kind: "option",
          optionId: "2",
        },
        delivery: "queue",
        origin: { kind: "user" },
      },
    );
    await call(workerTools, "report_assignment", { report });
    expect(await call(tools, "get_initiative", {})).toMatchObject({
      result: { content: [{ text: expect.stringContaining(report.summary) }] },
    });

    writeFileSync(join(worker.cwd, "import.txt"), "Issue importer\n");
    const target = { threadId: worker.id };
    execFileSync("git", ["add", "import.txt"], { cwd: worker.cwd });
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
        "Add importer",
      ],
      { cwd: worker.cwd },
    );
    expect(await call(tools, "review_assignment", { ...target, patchOffset: 0 })).toMatchObject({
      result: { content: [{ text: expect.stringContaining("+Issue importer") }] },
    });
    const doc = projectDocs.create(coordinator.projectId, {
      title: "Labels",
      markdown: "Findings",
    });
    send.mockClear();
    expect(
      await call(workerTools, "post_initiative_update", { body: "Reproduction details" }),
    ).toMatchObject({ result: { content: [{ text: expect.stringContaining("posted") }] } });
    expect(
      await call(tools, "post_initiative_update", {
        body: "Labels are case-sensitive.",
        docId: doc.id,
        kind: "research-finding",
        threadId: research!.id,
      }),
    ).toMatchObject({ result: { content: [{ text: expect.stringContaining("posted") }] } });
    expect(
      await call(tools, "post_initiative_update", {
        ...target,
        body: "Patch reviewed and tests passed.",
        kind: "review-result",
      }),
    ).toMatchObject({ result: { content: [{ text: expect.stringContaining("posted") }] } });
    expect(send).not.toHaveBeenCalled();

    const verificationBrief = "Check the importer output.";
    const committed = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: worker.cwd,
      encoding: "utf8",
    }).trim();
    expect(
      await call(tools, "spawn_agent", { kind: "verifier", ...target, brief: verificationBrief }),
    ).toMatchObject({
      result: { content: [{ text: expect.stringContaining(committed) }] },
    });
    const verifier = threadStmts.listVerifiers(coordinator.id)[0]!;
    expect(verifier).toMatchObject({
      assignment: null,
      mode: "local",
      branch: null,
      verification: { commit: committed, report: null, workerId: worker.id },
    });
    expect(verifier.cwd).toBe(worker.cwd);
    expect(existsSync(join(dir, ".agentforge", "worktrees", verifier.id))).toBe(false);
    expect(readFileSync(join(verifier.cwd, "import.txt"), "utf8")).toBe("Issue importer\n");
    expect(send).toHaveBeenLastCalledWith(
      verifier,
      verificationBrief,
      undefined,
      expect.objectContaining({
        origin: delegation,
      }),
    );
    const verifierTools = createAgentforgeTools(verifier, threads, { broadcast, handlers });
    servers.push(verifierTools);
    const verificationReport = { outcome: "passed", summary: "Checked committed importer output." };
    expect(await call(workerTools, "report_verification", verificationReport)).toMatchObject({
      result: { isError: true },
    });
    const temporaryFile = join(verifier.cwd, "temporary.txt");
    writeFileSync(temporaryFile, "A modified checkout cannot attest to the snapshot");
    expect(await call(verifierTools, "report_verification", verificationReport)).toMatchObject({
      result: { isError: true },
    });
    rmSync(temporaryFile);
    expect(await call(verifierTools, "report_verification", verificationReport)).toMatchObject({
      result: { content: [{ text: expect.stringContaining(verificationReport.summary) }] },
    });

    writeFileSync(join(worker.cwd, "import.txt"), "Updated importer\n");
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--no-gpg-sign",
        "-qam",
        "Update importer",
      ],
      { cwd: worker.cwd },
    );
    expect(readFileSync(join(verifier.cwd, "import.txt"), "utf8")).toBe("Updated importer\n");

    expect(
      await call(verifierTools, "report_verification", { ...verificationReport, summary: "Stale" }),
    ).toMatchObject({ result: { isError: true } });
    execFileSync("git", ["reset", "--hard", committed], { cwd: worker.cwd });

    expect(await call(workerTools, "list_initiative_activity", {})).toMatchObject({
      result: { content: [{ text: expect.stringContaining("Patch reviewed and tests passed.") }] },
    });
    const entries = listInitiativeActivity(coordinator.id).entries;
    expect(entries).toMatchObject([
      { kind: "verification-passed", taskId: milestone.id, threadId: verifier.id },
      { kind: "verification-started", taskId: milestone.id, threadId: verifier.id },
      { kind: "review-result", taskId: milestone.id, threadId: worker.id },
      { kind: "research-finding", docId: doc.id, threadId: research!.id },
      { author: worker.title, kind: "update" },
      { body: report.summary, kind: "ready" },
      { body: expect.stringContaining(decision.question), kind: "decision-requested" },
      { kind: "research-started", threadId: research!.id },
      { body: dispatch.prompt, kind: "assignment", taskId: milestone.id },
    ]);
    expect(existsSync(join(dir, "import.txt"))).toBe(false);
    await threads.archive(worker.id);
    expect(broadcast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        archivedThreads: [
          expect.objectContaining({
            id: worker.id,
            assignment: expect.objectContaining({ report }),
          }),
        ],
        type: "threads-sync",
      }),
    );

    closeDb();
    initDb(dir);
    expect(threadStmts.get(coordinator.id)?.initiative).toEqual({
      goal,
      decision: pendingDecision,
    });
    expect(threadStmts.get(worker.id)?.assignment?.report).toEqual(report);
    expect(listInitiativeActivity(coordinator.id).entries).toEqual(entries);
    expect(threadStmts.get(verifier.id)?.verification?.report).toEqual(verificationReport);
    for (const body of ["First", "Second"]) {
      recordInitiativeActivity({
        author: coordinatorSender.title,
        body,
        coordinatorId: coordinator.id,
        kind: "update",
      });
    }
    const latest = listInitiativeActivity(coordinator.id);
    expect(latest.entries).toHaveLength(10);
    expect(latest.nextBefore).toBe(latest.entries.at(-1)?.id);
    expect(listInitiativeActivity(coordinator.id, latest.nextBefore)).toEqual({
      entries: entries.slice(-1),
      nextBefore: undefined,
    });
    expect(() => listInitiativeActivity(other.id)).toThrow("Initiative not found");

    const followUp = taskService.create(coordinator.id, {
      source: "agent",
      title: "Document import",
    });
    const prerequisites = { taskId: followUp.id, dependsOn: [milestone.id] };
    expect(await call(tools, "set_milestone_dependencies", prerequisites)).toMatchObject({
      result: { content: [{ text: expect.stringContaining(milestone.id) }] },
    });
    expect(
      await call(tools, "set_milestone_dependencies", {
        taskId: milestone.id,
        dependsOn: [followUp.id],
      }),
    ).toMatchObject({ result: { isError: true } });
    expect(
      await call(tools, "set_milestone_dependencies", {
        taskId: followUp.id,
        dependsOn: [foreignTask.id],
      }),
    ).toMatchObject({ result: { isError: true } });
    expect(taskStmts.get(followUp.id)?.dependsOn).toEqual([milestone.id]);
    expect(await call(tools, "get_initiative", {})).toMatchObject({
      result: { content: [{ text: expect.stringContaining('"blockedBy": [\n') }] },
    });
    taskService.update(milestone.id, { status: "done" });
    expect(await call(tools, "get_initiative", {})).toMatchObject({
      result: { content: [{ text: expect.not.stringContaining('"blockedBy": [\n') }] },
    });
    taskService.delete(milestone.id);
    expect(taskStmts.get(followUp.id)?.dependsOn).toBeUndefined();

    expect(
      await call(tools, "create_user_task", { title: "Approve the release notes" }),
    ).toMatchObject({ result: { content: [{ text: expect.stringContaining('"user"') }] } });
    expect(await call(tools, "get_initiative", {})).toMatchObject({
      result: { content: [{ text: expect.not.stringContaining("Approve the release notes") }] },
    });

    await threads.unarchive(worker.id);
    const update = { body: "Run the full import test before reporting ready." };
    send.mockClear();
    expect(
      await call(tools, "post_initiative_update", { ...update, recipientThreadId: other.id }),
    ).toMatchObject({ result: { isError: true } });
    expect(
      await call(tools, "post_initiative_update", { ...update, recipientThreadId: worker.id }),
    ).toMatchObject({ result: { content: [{ text: expect.stringContaining('"activityId"') }] } });
    expect(
      await call(verifierTools, "report_verification", {
        outcome: "failed",
        summary: "Import test failed.",
      }),
    ).toMatchObject({
      result: { content: [{ text: expect.stringContaining("Import test failed.") }] },
    });
    const handoffs = pendingInitiativeHandoffs(coordinator.id, worker.id);
    expect(handoffs).toMatchObject([
      { kind: "verification-failed", recipient: { threadId: worker.id, acknowledgedAt: null } },
      { body: update.body, recipient: { threadId: worker.id, acknowledgedAt: null } },
    ]);
    expect(
      await call(workerTools, "list_initiative_activity", { pendingForMe: true }),
    ).toMatchObject({
      result: { content: [{ text: expect.stringContaining(update.body) }] },
    });
    expect(await call(tools, "list_initiative_activity", { pendingForMe: true })).toMatchObject({
      result: { content: [{ text: expect.stringContaining('"entries": []') }] },
    });

    const activityId = handoffs[0]!.id;
    expect(await call(tools, "acknowledge_initiative_handoff", { activityId })).toMatchObject({
      result: { isError: true },
    });
    expect(await call(workerTools, "acknowledge_initiative_handoff", { activityId })).toMatchObject(
      { result: { content: [{ text: expect.stringContaining('"acknowledged": true') }] } },
    );
    const acknowledged = listInitiativeActivity(coordinator.id).entries.find(
      (entry) => entry.id === activityId,
    );
    expect(acknowledged?.recipient?.acknowledgedAt).toEqual(expect.any(Number));
    await call(workerTools, "acknowledge_initiative_handoff", { activityId });
    expect(send).not.toHaveBeenCalled();

    closeDb();
    initDb(dir);
    expect(pendingInitiativeHandoffs(coordinator.id, worker.id)).toEqual(handoffs.slice(1));
    expect(
      listInitiativeActivity(coordinator.id).entries.find((entry) => entry.id === activityId),
    ).toEqual(acknowledged);
    await threads.delete(verifier.id);
    expect(readFileSync(join(worker.cwd, "import.txt"), "utf8")).toBe("Issue importer\n");
  } finally {
    await Promise.all(servers.map((tools) => tools.close()));
    send.mockRestore();
    closeDb();
    rmSync(dir, { recursive: true, force: true });
  }
});
