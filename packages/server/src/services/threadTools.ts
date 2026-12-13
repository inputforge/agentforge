import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { AgentType, Thread } from "@agentforge/common/types";
import { projectStmts, taskStmts, threadStmts } from "../db/index.ts";
import { activityThread, recordInitiativeActivity } from "./initiativeActivity.ts";
import { registerInitiativeTools } from "./initiativeTools.ts";
import { failure, text } from "./mcpResults.ts";
import { briefTask } from "./taskTools.ts";
import { lastReply, recentTurns } from "./threadMessages.ts";
import { titleFromPrompt, type ThreadService } from "./ThreadService.ts";
import { threadSessions } from "./ThreadSessionManager.ts";
import { MAX_WAIT_SECONDS, TurnWaits } from "./turnWaits.ts";

const DEFAULT_WAIT_SECONDS = 600;

const waits = new TurnWaits();

function statusOf(thread: Thread): Thread["status"] {
  return threadSessions.isBusy(thread.id) ? "running" : thread.status;
}

function briefThread(thread: Thread, self: string) {
  return {
    agentType: thread.agentType,
    ...(thread.assignment && { assignment: thread.assignment }),
    ...(thread.verification && { verification: thread.verification }),
    branch: thread.branch,
    mode: thread.mode,
    planMode: thread.planMode,
    project: projectStmts.get.get(thread.projectId)?.name ?? thread.projectId,
    projectId: thread.projectId,
    self: thread.id === self,
    status: statusOf(thread),
    threadId: thread.id,
    title: thread.title,
  };
}

const agentTypeInput = z
  .enum(["claude-code", "codex", "antigravity"])
  .optional()
  .describe("Defaults to yours");
const promptInput = z.string().trim().min(1);
const spawnAgentInput = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("worker"),
      agentType: agentTypeInput,
      baseBranch: z
        .string()
        .optional()
        .describe("Git ref or commit. Defaults to the project's base branch"),
      mode: z.enum(["worktree", "local"]).optional().describe("Defaults to worktree"),
      projectId: z.string().optional().describe("Defaults to this thread's project"),
      prompt: promptInput.optional().describe("Omit to create an idle thread"),
      taskId: z
        .string()
        .optional()
        .describe("Required for initiative workers: an existing coordinator milestone"),
      title: z.string().optional(),
    }),
    z.strictObject({
      kind: z.literal("scout"),
      prompt: promptInput.describe(
        "Research question. Collect findings with wait_for_threads or read_thread",
      ),
      title: z.string().trim().min(1).max(72).optional(),
    }),
    z.strictObject({
      kind: z.literal("verifier"),
      agentType: agentTypeInput,
      brief: z.string().trim().min(1).max(4000).describe("Acceptance criteria and checks to run"),
      threadId: z.string().min(1).describe("Implementation worker to verify"),
    }),
  ])
  .meta({ type: "object" });

type SpawnAgentInput = z.infer<typeof spawnAgentInput>;

async function spawnWorker(
  threads: ThreadService,
  parent: Thread,
  {
    agentType,
    baseBranch,
    mode,
    projectId,
    prompt = "",
    taskId,
    title,
  }: Extract<SpawnAgentInput, { kind: "worker" }>,
) {
  if (parent.initiative && !taskId) {
    return failure("Create or pick a milestone from your tasks and pass its taskId.");
  }
  const type: AgentType = agentType ?? parent.agentType;
  const child = await threads.create(
    {
      agentType: type,
      baseBranch,
      customCommand: type === "custom" ? parent.command : undefined,
      mode: mode ?? "worktree",
      planMode: false,
      projectId: projectId ?? parent.projectId,
      prompt: "",
      title: title?.trim() || titleFromPrompt(prompt),
    },
    parent.initiative && taskId
      ? { brief: prompt.trim(), coordinatorId: parent.id, taskId }
      : undefined,
  );
  if (!prompt) return text(briefThread(child, parent.id));
  try {
    await threads.sendCrossThreadMessage(child.id, parent, prompt, "delegation");
  } catch (error) {
    return text({
      ...briefThread(threadStmts.get(child.id) ?? child, parent.id),
      startupError: (error as Error).message,
    });
  }
  return text(briefThread(threadStmts.get(child.id) ?? child, parent.id));
}

async function spawnScout(
  threads: ThreadService,
  coordinator: Thread,
  { prompt, title }: Extract<SpawnAgentInput, { kind: "scout" }>,
) {
  const scout = await threads.create(
    {
      agentType: "claude-code",
      mode: "local",
      planMode: true,
      projectId: coordinator.projectId,
      prompt:
        "Investigate in read-only mode. Reply in chat with concise findings and supporting sources.\n\n" +
        prompt,
      title: title ?? titleFromPrompt(prompt),
    },
    undefined,
    {
      kind: "agent",
      action: "delegation",
      sender: { id: coordinator.id, title: coordinator.title },
    },
  );
  recordInitiativeActivity({
    ...activityThread(scout),
    author: coordinator.title,
    body: prompt,
    coordinatorId: coordinator.id,
    kind: "research-started",
  });
  return text(briefThread(scout, coordinator.id));
}

/** Plan mode is read-only; handing work to another agent would route around that. */
const PLAN_MODE_REFUSAL =
  "This thread is in plan mode and read-only: it cannot start or steer other threads. " +
  "Put the delegation in your plan instead.";

function liveOther(id: string, self: string): Thread | string {
  const thread = threadStmts.get(id);
  if (!thread || thread.archivedAt !== null) {
    return `No live thread ${id}. Call list_threads for valid ids.`;
  }
  if (thread.id === self) {
    return "That is this thread.";
  }
  return thread;
}

function waitUntilIdle(ids: string[], timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (idle: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(idle);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });
    void Promise.all(ids.map((id) => threadSessions.whenIdle(id))).then(() => finish(true));
  });
}

/**
 * Cross-thread collaboration, bound to the calling thread. These replace the agent's own
 * native delegation: helpers are visible threads, and messages can steer active turns.
 */
export function registerThreadTools(
  server: McpServer,
  selfId: string,
  threads: ThreadService,
): void {
  const self = () => threadStmts.get(selfId)!;
  registerInitiativeTools(server, selfId, threads);

  server.registerTool(
    "list_threads",
    {
      description:
        "List AgentForge threads (other agents working in this or other projects), with ids, " +
        "status and branch. Use it to find a thread to message, read or wait on.",
      inputSchema: z.object({
        allProjects: z.boolean().optional().describe("Include other projects' threads"),
      }),
    },
    ({ allProjects }) => {
      const projectId = self().projectId;
      return text(
        threadStmts
          .list()
          .filter((t) => allProjects || t.projectId === projectId)
          .map((t) => briefThread(t, selfId)),
      );
    },
  );

  server.registerTool(
    "read_thread",
    {
      description:
        "Read another thread: its status, tasks, plan and latest prompts with the agent's replies.",
      inputSchema: z.object({
        threadId: z.string(),
        turns: z.number().int().min(1).max(20).optional().describe("Recent turns, default 3"),
      }),
    },
    ({ threadId, turns }) => {
      const thread = threadStmts.get(threadId);
      if (!thread) {
        return failure(`No thread ${threadId}. Call list_threads for valid ids.`);
      }
      const chat = threadSessions.getChat(thread.id);
      return text({
        ...briefThread(thread, selfId),
        cwd: thread.cwd,
        lastError: chat.lastError,
        plan: chat.plan,
        queuedPrompts: chat.queued.length,
        tasks: taskStmts.listByThread(thread.id).map(briefTask),
        turns: recentTurns(chat, turns ?? 3),
      });
    },
  );

  server.registerTool(
    "spawn_agent",
    {
      description:
        "Launch a visible AgentForge agent. Use worker for implementation, scout for read-only research, or verifier to check an initiative worker’s committed changes in its existing checkout. Scouts and verifiers require an initiative coordinator.",
      inputSchema: spawnAgentInput,
    },
    async (input) => {
      const parent = self();
      if (parent.planMode) return failure(PLAN_MODE_REFUSAL);
      if (parent.assignment || parent.verification) {
        return failure("Ask your coordinator to dispatch additional initiative agents.");
      }
      try {
        switch (input.kind) {
          case "worker":
            return await spawnWorker(threads, parent, input);
          case "scout":
            return await spawnScout(threads, threads.requireCoordinator(selfId), input);
          case "verifier": {
            const verifier = await threads.spawnVerifier(
              selfId,
              input.threadId,
              input.brief,
              input.agentType,
            );
            return text({ ...verifier.verification, threadId: verifier.id });
          }
        }
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );

  server.registerTool(
    "send_message",
    {
      description:
        "Send a message naming you as the sender. Starts an idle agent or steers its active turn. " +
        "If the receiver cannot accept steering, retry when it is idle.",
      inputSchema: z.object({ message: z.string().trim().min(1), threadId: z.string() }),
    },
    async ({ message, threadId }) => {
      const sender = self();
      if (sender.planMode) {
        return failure(PLAN_MODE_REFUSAL);
      }
      const target = liveOther(threadId, selfId);
      if (typeof target === "string") {
        return failure(target);
      }
      try {
        const delivery = await threads.sendCrossThreadMessage(target.id, sender, message);
        return text({ delivery, threadId: target.id });
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );

  server.registerTool(
    "wait_for_threads",
    {
      description:
        "Block until every listed thread has finished its current turn (including queued " +
        "prompts), then return each one's status and latest reply. Returns early on timeout.",
      inputSchema: z.object({
        threadIds: z.array(z.string()).min(1).max(10),
        timeoutSeconds: z.number().int().min(1).max(MAX_WAIT_SECONDS).optional(),
      }),
    },
    async ({ threadIds, timeoutSeconds }, ctx) => {
      const targets: Thread[] = [];
      for (const id of new Set(threadIds)) {
        const target = liveOther(id, selfId);
        if (typeof target === "string") {
          return failure(target);
        }
        targets.push(target);
      }
      const ids = targets.map((t) => t.id);
      const cycle = waits.cycle(selfId, ids);
      if (cycle) {
        return failure(
          `Waiting would deadlock: ${cycle.join(" → ")} is already waiting on you. Finish your ` +
            "turn, or answer it with send_message, instead.",
        );
      }

      const release = waits.add(selfId, ids);
      let finished: boolean;
      try {
        finished = await waitUntilIdle(
          ids,
          (timeoutSeconds ?? DEFAULT_WAIT_SECONDS) * 1000,
          ctx.mcpReq.signal,
        );
      } finally {
        release();
      }

      return text({
        finished,
        messagesQueuedForYou: threadSessions.getChat(selfId).queued.length,
        threads: ids.map((id) => {
          const thread = threadStmts.get(id);
          const chat = threadSessions.getChat(id);
          return {
            busy: threadSessions.isBusy(id),
            lastError: chat.lastError,
            reply: lastReply(chat),
            status: thread ? statusOf(thread) : "deleted",
            threadId: id,
            title: thread?.title ?? null,
          };
        }),
      });
    },
  );

  server.registerTool(
    "interrupt_thread",
    {
      description: "Stop another thread's running turn and drop the prompts queued behind it.",
      inputSchema: z.object({ threadId: z.string() }),
    },
    ({ threadId }) => {
      if (self().planMode) {
        return failure(PLAN_MODE_REFUSAL);
      }
      const target = liveOther(threadId, selfId);
      if (typeof target === "string") {
        return failure(target);
      }
      threadSessions.interrupt(target.id);
      return text({ interrupted: target.id });
    },
  );
}
