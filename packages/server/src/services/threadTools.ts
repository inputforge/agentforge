import { threadArtifacts } from "./fileArtifacts.ts";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  AGENT_TYPES,
  type AgentType,
  type ProjectThread,
  type Thread,
} from "@agentforge/common/types";
import { fleetCall } from "./fleet.ts";
import {
  fleetPeers,
  remoteJobs,
  delegationStmts,
  projectStmts,
  taskStmts,
  threadStmts,
} from "../db/index.ts";
import { gitFor } from "./ProjectService.ts";
import { discoverConfig } from "./agentConfig.ts";
import { activityThread, recordInitiativeActivity } from "./initiativeActivity.ts";
import { registerInitiativeTools } from "./initiativeTools.ts";
import { failure, text } from "./mcpResults.ts";
import { briefTask } from "./taskTools.ts";
import { lastReply, recentTurns } from "./threadMessages.ts";
import { titleFromPrompt, type ThreadService } from "./ThreadService.ts";
import { threadSessions } from "./ThreadSessionManager.ts";
import { MAX_WAIT_SECONDS, TurnWaits } from "./turnWaits.ts";

const DEFAULT_WAIT_SECONDS = 600;
const MAX_SILENT_WAIT_SECONDS = 120;
const PROGRESS_INTERVAL_SECONDS = 30;

const waits = new TurnWaits();

function statusOf(thread: Thread): Thread["status"] {
  return threadSessions.isBusy(thread.id) ? "running" : thread.status;
}

function briefThread(thread: Thread, self: string) {
  return {
    agentType: thread.agentType,
    ...(thread.parentThreadId && {
      parentThreadId: thread.parentThreadId,
      lifetime: thread.lifetime,
    }),
    ...(thread.assignment && { assignment: thread.assignment }),
    ...(thread.verification && { verification: thread.verification }),
    branch: thread.branch,
    mode: thread.mode,
    planMode: thread.planMode,
    project: thread.projectId && (projectStmts.get.get(thread.projectId)?.name ?? thread.projectId),
    projectId: thread.projectId,
    self: thread.id === self,
    status: statusOf(thread),
    threadId: thread.id,
    title: thread.title,
  };
}

const agentTypeInput = z.enum(AGENT_TYPES).optional().describe("Defaults to yours");
const modelInput = z
  .string()
  .trim()
  .min(1)
  .optional()
  .describe("Model id from orchestrator_capabilities");
const customSource = z
  .string()
  .optional()
  .describe(
    "For custom agents, reuse this existing custom thread's command. Defaults to yourself.",
  );
function commandFor(parent: Thread, type: AgentType, source?: string) {
  if (type !== "custom") return undefined;
  const thread = source ? threadStmts.get(source) : parent;
  if (thread?.agentType !== "custom" || thread.archivedAt !== null)
    throw new Error("Provide a live customThreadId from list_threads.");
  return thread.command;
}

async function models(projectId: string, type: AgentType, command?: string) {
  const project = projectStmts.get.get(projectId);
  if (!project) throw new Error("Unknown project. Call list_projects.");
  return (
    (await discoverConfig(project.localPath, type, command))?.filter(
      (o) => o.category === "model",
    ) ?? []
  );
}

async function modelConfig(projectId: string, type: AgentType, command?: string, model?: string) {
  if (!model) return undefined;
  const option = (await models(projectId, type, command)).find((o) =>
    o.choices.some((c) => c.id === model),
  );
  if (!option) throw new Error("Unknown model for this provider. Call orchestrator_capabilities.");
  return { [option.id]: model };
}

const promptInput = z.string().trim().min(1);
const lifetimeInput = z
  .enum(["persistent", "disposable"])
  .optional()
  .describe(
    "Persistent (default) stays open for messages until close_agent. Disposable needs a prompt, shares your current checkout, and closes after one result.",
  );
const spawnAgentInput = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("worker"),
      lifetime: lifetimeInput,
      serverId: z
        .string()
        .min(1)
        .optional()
        .describe("Remote machine from list_projects with fleet=true. Supply its projectId."),
      agentType: agentTypeInput,
      customThreadId: customSource,
      model: modelInput,
      baseBranch: z
        .string()
        .optional()
        .describe("Git ref or commit. Defaults to the project's base branch"),
      mode: z
        .enum(["worktree", "local"])
        .optional()
        .describe("Defaults to a worktree, or the shared local checkout before the first commit"),
      projectId: z
        .string()
        .optional()
        .describe("Defaults to this thread's project. Required from the system chat"),
      prompt: promptInput.optional().describe("Omit to create an idle thread"),
      taskId: z
        .string()
        .optional()
        .describe("Required for initiative workers: an existing coordinator milestone"),
      title: z.string().optional(),
    }),
    z.strictObject({
      kind: z.literal("scout"),
      lifetime: lifetimeInput,
      model: modelInput,
      prompt: promptInput.describe(
        "Research question. Collect findings with wait_for_threads or read_thread",
      ),
      title: z.string().trim().min(1).max(72).optional(),
    }),
    z.strictObject({
      kind: z.literal("verifier"),
      agentType: agentTypeInput,
      customThreadId: customSource,
      model: modelInput,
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
    lifetime = "persistent",
    customThreadId,
    model,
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
  const target = projectId ?? parent.projectId;
  if (!target) {
    return failure("Pass a projectId from list_projects.");
  }
  const disposable = lifetime === "disposable";
  if (
    disposable &&
    (!prompt ||
      (projectId && projectId !== parent.projectId) ||
      !parent.projectId ||
      parent.initiative ||
      baseBranch ||
      mode === "worktree")
  ) {
    return failure(
      "Disposable workers need a prompt and share your project checkout. Omit baseBranch, mode and projectId.",
    );
  }
  const type: AgentType = agentType ?? parent.agentType;
  const customCommand = commandFor(parent, type, customThreadId);
  const initialCheckout =
    disposable || (!mode && !baseBranch && !parent.initiative && (await gitFor(target).unborn()));
  const child = await threads.create(
    {
      agentType: type,
      baseBranch:
        baseBranch ??
        (!disposable && target === parent.projectId && parent.mode === "worktree"
          ? (parent.branch ?? undefined)
          : undefined),
      customCommand,
      config: await modelConfig(target, type, customCommand, model),
      mode: mode ?? (initialCheckout ? "local" : "worktree"),
      planMode: false,
      projectId: target,
      prompt,
      title: title?.trim() || titleFromPrompt(prompt),
    },
    parent.initiative && taskId
      ? { brief: prompt.trim(), coordinatorId: parent.id, taskId }
      : undefined,
    {
      kind: "agent",
      action: "delegation",
      lifetime,
      sender: { id: parent.id, title: parent.title },
    },
  );
  // Return the id as soon as the assignment is recorded. A provider may still
  // be starting when the parent chooses to inspect or close its child.
  return text(briefThread(threadStmts.get(child.id) ?? child, parent.id));
}

async function spawnScout(
  threads: ThreadService,
  coordinator: ProjectThread,
  { prompt, title, model, lifetime }: Extract<SpawnAgentInput, { kind: "scout" }>,
) {
  const scout = await threads.create(
    {
      agentType: "claude-code",
      config: await modelConfig(coordinator.projectId, "claude-code", undefined, model),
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
      lifetime,
      sender: { id: coordinator.id, title: coordinator.title },
    },
  );
  if (coordinator.initiative)
    recordInitiativeActivity({
      ...activityThread(scout),
      author: coordinator.title,
      body: prompt,
      coordinatorId: coordinator.id,
      kind: "research-started",
    });
  return text(briefThread(scout, coordinator.id));
}

/** The system chat's view of where work can go. */
function registerProjectList(server: McpServer): void {
  server.registerTool(
    "list_projects",
    {
      description:
        "List the user's AgentForge projects (repositories), with ids for spawn_agent and list_threads.",
      inputSchema: z.object({
        fleet: z
          .boolean()
          .optional()
          .describe("Include paired machines and their serverId for remote delegation"),
      }),
    },
    async ({ fleet }) => {
      const local = projectStmts.list.all().map(({ baseBranch, localPath, name, id }) => ({
        baseBranch,
        localPath,
        name,
        projectId: id,
      }));
      if (!fleet) return text(local);
      try {
        const peers = z
          .array(
            z.object({
              serverId: z.string(),
              name: z.string(),
              projects: z.array(
                z.object({
                  id: z.string(),
                  name: z.string(),
                  localPath: z.string(),
                  baseBranch: z.string().nullable(),
                }),
              ),
            }),
          )
          .parse(await fleetCall(null, {}));
        return text([
          ...local,
          ...peers.flatMap((peer) =>
            peer.projects.map(({ id, ...project }) => ({
              ...project,
              projectId: id,
              serverId: peer.serverId,
              machine: peer.name,
            })),
          ),
        ]);
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );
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

async function waitUntilIdle(
  ids: string[],
  timeoutSeconds: number,
  request: ServerContext["mcpReq"],
): Promise<boolean> {
  // MCP clients opt in per request. Without a token we cannot reset their idle timeout.
  const { _meta: meta } = request;
  const token = meta?.progressToken;
  const seconds =
    token === undefined ? Math.min(timeoutSeconds, MAX_SILENT_WAIT_SECONDS) : timeoutSeconds;
  const stop = new AbortController();
  const signal = AbortSignal.any([request.signal, stop.signal]);
  const timer = setTimeout(() => stop.abort(), seconds * 1000);
  let progressTimer: ReturnType<typeof setInterval> | undefined;
  if (token !== undefined && seconds > PROGRESS_INTERVAL_SECONDS) {
    let elapsed = 0;
    progressTimer = setInterval(() => {
      elapsed += PROGRESS_INTERVAL_SECONDS;
      const busy = ids.filter((id) => threadSessions.isBusy(id)).length;
      void request
        .notify({
          method: "notifications/progress",
          params: {
            progressToken: token,
            progress: elapsed,
            total: seconds,
            message: `Waited ${elapsed}s. ${busy} of ${ids.length} threads still running.`,
          },
        })
        .catch(() => stop.abort());
    }, PROGRESS_INTERVAL_SECONDS * 1000);
  }
  try {
    await Promise.all(ids.map((id) => threadSessions.whenIdle(id, signal)));
    return !signal.aborted;
  } finally {
    clearTimeout(timer);
    clearInterval(progressTimer);
  }
}

/**
 * Cross-thread collaboration, bound to the calling thread. These replace the agent's own
 * native delegation. Both persistent threads and one-shot runs have inspectable histories.
 */
export function registerThreadTools(
  server: McpServer,
  selfId: string,
  threads: ThreadService,
): void {
  const self = () => threadStmts.get(selfId)!;
  registerProjectList(server);
  server.registerTool(
    "orchestrator_capabilities",
    {
      description:
        "List provider ids. Pass agentType to discover its selectable models in a project. Custom agents reuse an existing customThreadId.",
      inputSchema: z.object({
        agentType: z.enum(AGENT_TYPES).optional(),
        serverId: z.string().optional(),
        projectId: z.string().optional(),
        customThreadId: customSource,
      }),
    },
    async ({ agentType, projectId, customThreadId, serverId }) => {
      if (!agentType) return text({ agentTypes: AGENT_TYPES });
      const parent = self();
      const target = projectId ?? parent.projectId;
      if (!target) return failure("Pass a projectId from list_projects.");
      try {
        if (serverId)
          return text(
            await fleetCall(serverId, { action: "models", agentType, projectId, customThreadId }),
          );
        return text({
          agentType,
          models: await models(target, agentType, commandFor(parent, agentType, customThreadId)),
        });
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );
  if (self().projectId !== null) {
    registerInitiativeTools(server, selfId, threads);
  }

  server.registerTool(
    "list_delegations",
    {
      description:
        "Track your spawned agents and their initial assignment results. Completion, cancellation and failure automatically send you a message. Use interrupt_thread to stop running work.",
      inputSchema: z.object({
        activeOnly: z.boolean().optional(),
        threadId: z.string().optional().describe("One child thread id"),
      }),
    },
    ({ activeOnly, threadId }) =>
      text(
        [
          ...delegationStmts
            .list(selfId)
            .map((row) => ({ ...row, artifacts: threadArtifacts(row.threadId) })),
          ...remoteJobs.list(selfId),
        ].filter(
          (row) =>
            (!activeOnly || row.finishedAt === null) && (!threadId || row.threadId === threadId),
        ),
      ),
  );

  server.registerTool(
    "search_threads",
    {
      description:
        "Find live project threads by literal text in titles, prompts or replies. Use read_thread for context.",
      inputSchema: z.object({
        query: z.string().trim().min(1),
        allProjects: z.boolean().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    ({ query, allProjects, limit = 10 }) => {
      const projectId = self().projectId;
      const needle = query.toLowerCase();
      const results = [];
      for (const thread of threadStmts.list()) {
        if (!allProjects && projectId && thread.projectId !== projectId) continue;
        let match = thread.title;
        if (!match.toLowerCase().includes(needle)) {
          const found = threadSessions.searchChat(thread.id, needle);
          if (!found) continue;
          match = found;
        }
        const at = match.toLowerCase().indexOf(needle);
        results.push({
          ...briefThread(thread, selfId),
          snippet: match.slice(Math.max(0, at - 80), at + 160),
        });
        if (results.length >= limit) break;
      }
      return text(results);
    },
  );

  server.registerTool(
    "list_threads",
    {
      description:
        "List AgentForge threads (other agents working in this or other projects), with ids, " +
        "status and branch. Use it to find a thread to message, read or wait on.",
      inputSchema: z.object({
        serverId: z
          .string()
          .optional()
          .describe("List destination threads to find a customThreadId"),
        allProjects: z.boolean().optional().describe("Include other projects' threads"),
      }),
    },
    async ({ allProjects, serverId }) => {
      if (serverId) return remoteTool(serverId, { action: "list" });
      const projectId = self().projectId;
      return text(
        threadStmts
          .list()
          .filter((t) => allProjects || projectId === null || t.projectId === projectId)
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
    async ({ threadId, turns }) => {
      const job = remoteJobs.get(threadId);
      if (job?.serverId) return remoteTool(job.serverId, { action: "read", threadId, turns });
      const thread = threadStmts.get(threadId);
      if (!thread) {
        return failure(`No thread ${threadId}. Call list_threads for valid ids.`);
      }
      const chat = threadSessions.getChat(thread.id);
      return text({
        ...briefThread(thread, selfId),
        cwd: thread.cwd,
        delegation: delegationStmts.get(threadId),
        artifacts: threadArtifacts(threadId),
        models: chat.config?.filter((o) => o.category === "model"),
        preferredConfig: chat.preferredConfig,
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
        "Delegate work. Use lifetime disposable for a one-shot result in your checkout. Persistent (default) creates a thread you can message and close with close_agent. For a persistent worker on another machine use list_projects with fleet=true and pass serverId and projectId. Its initial result is sent to you automatically. Track with list_delegations. Discover providers and model ids with orchestrator_capabilities. Omit the worker prompt to start idle, then use send_message. Use worker for implementation, scout for read-only research, or verifier to check an initiative worker’s committed changes in its existing checkout. Scouts use Claude plan mode. Only initiative coordinators can use verifiers.",
      inputSchema: spawnAgentInput,
    },
    async (input) => {
      const parent = self();
      if (parent.planMode) return failure(PLAN_MODE_REFUSAL);
      if (parent.lifetime === "disposable")
        return failure(
          "A disposable worker cannot start children. Return your result to the parent.",
        );
      try {
        switch (input.kind) {
          case "worker":
            if (input.serverId) {
              if (input.lifetime === "disposable")
                return failure("Disposable workers share your local checkout.");
              if (input.taskId)
                return failure(
                  "Initiative milestones require a worker on the coordinator’s server.",
                );
              if (!input.projectId)
                return failure("Select a remote projectId with list_projects({fleet:true}).");
              const { serverId, ...worker } = input;
              const child = z
                .object({
                  threadId: z.string().uuid(),
                  title: z.string(),
                  agentType: z.enum(AGENT_TYPES),
                })
                .parse(
                  await fleetCall(serverId, {
                    action: "spawn",
                    worker: { ...worker, agentType: input.agentType ?? parent.agentType },
                    sender: { id: parent.id, title: parent.title },
                  }),
                );
              if (threadStmts.get(child.threadId))
                return failure("Destination returned a conflicting thread id.");
              remoteJobs.create(child.threadId, parent.id, serverId);
              return text({ ...child, serverId, projectId: input.projectId });
            }
            return await spawnWorker(threads, parent, input);
          case "scout":
            if (!parent.projectId) return failure("Scouts need a project thread.");
            return await spawnScout(threads, { ...parent, projectId: parent.projectId }, input);
          case "verifier": {
            const coordinator = threads.requireCoordinator(selfId);
            const type = input.agentType ?? parent.agentType;
            const command = commandFor(parent, type, input.customThreadId);
            const verifier = await threads.spawnVerifier(
              selfId,
              input.threadId,
              input.brief,
              type,
              await modelConfig(coordinator.projectId, type, command, input.model),
              command,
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
    "close_agent",
    {
      description:
        "Close one of your local subagents. Stops pending work, releases the session and retains its result and artifacts. Persistent threads are archived and restorable. Safe to repeat. To cancel only the current turn, use interrupt_thread.",
      inputSchema: z.strictObject({ threadId: z.string().min(1) }),
    },
    async ({ threadId }) => {
      if (self().planMode) return failure(PLAN_MODE_REFUSAL);
      try {
        const result = await threads.closeAgent(selfId, threadId);
        return text({ ...result, artifacts: threadArtifacts(threadId) });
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
      const job = remoteJobs.get(threadId);
      if (job?.serverId)
        return remoteTool(job.serverId, {
          action: "send",
          threadId,
          message,
          sender: { id: sender.id, title: sender.title },
        });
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
        "prompts), then return each one's status and latest reply. Without MCP progress, " +
        `waits are capped at ${MAX_SILENT_WAIT_SECONDS}s. If finished is false, call again for busy threads.`,
      inputSchema: z.object({
        threadIds: z.array(z.string()).min(1).max(10),
        timeoutSeconds: z.number().int().min(1).max(MAX_WAIT_SECONDS).optional(),
      }),
    },
    async ({ threadIds, timeoutSeconds }, ctx) => {
      const targets: Thread[] = [];
      const remote: { serverId: string; threadId: string }[] = [];
      for (const id of new Set(threadIds)) {
        const job = remoteJobs.get(id);
        if (job?.serverId) {
          remote.push({ serverId: job.serverId, threadId: id });
          continue;
        }
        const retired = threadStmts.get(id);
        // A one-shot worker can retire before the parent gets to wait for it.
        const target =
          retired?.parentThreadId === selfId && retired.archivedAt !== null
            ? retired
            : liveOther(id, selfId);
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
      let remoteReplies: { busy: boolean; threadId: string }[];
      try {
        const seconds = remote.length
          ? Math.min(timeoutSeconds ?? 60, 60)
          : (timeoutSeconds ?? DEFAULT_WAIT_SECONDS);
        const [localDone, replies] = await Promise.all([
          waitUntilIdle(ids, seconds, ctx.mcpReq),
          Promise.all(
            remote.map(async ({ serverId, threadId }) => {
              const result = await fleetCall(serverId, { action: "wait", threadId, seconds });
              return z
                .object({
                  busy: z.boolean(),
                  reply: z.string().nullable(),
                  title: z.string(),
                  lastError: z.string().nullish(),
                  status: z.string(),
                  threadId: z.string(),
                })
                .parse(result);
            }),
          ),
        ]);
        remoteReplies = replies;
        finished = localDone && replies.every((r) => !r.busy);
      } catch (error) {
        return failure((error as Error).message);
      } finally {
        release();
      }

      return text({
        finished,
        messagesQueuedForYou: threadSessions.getChat(selfId).queued.length,
        threads: [
          ...remoteReplies,
          ...ids.map((id) => {
            const thread = threadStmts.get(id);
            const chat = threadSessions.getChat(id);
            return {
              busy: threadSessions.isBusy(id),
              ...(thread?.parentThreadId === selfId && {
                delegation: delegationStmts.get(id),
                artifacts: threadArtifacts(id),
              }),
              lastError: chat.lastError,
              reply: lastReply(chat),
              status: thread ? statusOf(thread) : "deleted",
              threadId: id,
              title: thread?.title ?? null,
            };
          }),
        ],
      });
    },
  );

  server.registerTool(
    "interrupt_thread",
    {
      description: "Stop another thread's running turn and drop the prompts queued behind it.",
      inputSchema: z.object({ threadId: z.string() }),
    },
    async ({ threadId }) => {
      if (self().planMode) {
        return failure(PLAN_MODE_REFUSAL);
      }
      const job = remoteJobs.get(threadId);
      if (job?.serverId) return remoteTool(job.serverId, { action: "interrupt", threadId });
      const target = liveOther(threadId, selfId);
      if (typeof target === "string") {
        return failure(target);
      }
      threadSessions.interrupt(target.id);
      return text({ interrupted: target.id });
    },
  );
}

async function remoteTool(serverId: string, input: unknown) {
  try {
    return text(await fleetCall(serverId, input));
  } catch (error) {
    return failure((error as Error).message);
  }
}

const senderSchema = z.object({ id: z.string().min(1), title: z.string() });
const fleetInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.literal("spawn"), worker: spawnAgentInput, sender: senderSchema }),
  z.object({
    action: z.literal("models"),
    projectId: z.string(),
    agentType: z.enum(AGENT_TYPES),
    customThreadId: z.string().optional(),
  }),
  z.object({
    action: z.literal("wait"),
    threadId: z.string(),
    seconds: z.number().int().min(1).max(60),
  }),
  z.object({ action: z.literal("status"), threadId: z.string() }),
  z.object({
    action: z.literal("read"),
    threadId: z.string(),
    turns: z.number().int().min(1).max(20).optional(),
  }),
  z.object({ action: z.literal("interrupt"), threadId: z.string() }),
  z.object({
    action: z.literal("send"),
    threadId: z.string(),
    message: promptInput,
    sender: senderSchema,
  }),
]);

// Destination only. Requests terminate here, never forward to another paired server.
export async function runFleetWorker(threads: ThreadService, raw: unknown, sourceId?: string) {
  const input = fleetInput.parse(raw);
  if (input.action === "list") return threadStmts.list().map((t) => briefThread(t, ""));
  if (input.action === "spawn" || input.action === "models") {
    const opts = input.action === "spawn" ? input.worker : input;
    if ("kind" in opts && (opts.kind !== "worker" || opts.serverId || opts.taskId))
      throw new Error("Expected a standalone worker.");
    const { agentType, projectId, customThreadId } = opts;
    if (!agentType || !projectId) throw new Error("Select a provider and destination project.");
    const source = customThreadId ? threadStmts.get(customThreadId) : undefined;
    if (
      agentType === "custom" &&
      (!source || source.archivedAt !== null || source.agentType !== "custom")
    )
      throw new Error("Choose a customThreadId on the destination.");
    const customCommand = agentType === "custom" ? source?.command : undefined;
    if (!("kind" in opts))
      return { agentType, models: await models(projectId, agentType, customCommand) };
    if (input.action !== "spawn") throw new Error("Expected worker.");
    if (opts.lifetime === "disposable")
      throw new Error("Disposable workers share the parent's checkout.");
    const child = await threads.create({
      agentType,
      projectId,
      customCommand,
      config: await modelConfig(projectId, agentType, customCommand, opts.model),
      baseBranch: opts.baseBranch,
      mode: opts.mode ?? "worktree",
      planMode: false,
      prompt: "",
      title: opts.title?.trim() || titleFromPrompt(opts.prompt ?? ""),
    });
    remoteJobs.create(child.id, input.sender.id, null, sourceId);
    if (opts.prompt) {
      // Acknowledge the durable child before potentially slow provider initialization.
      void threads
        .sendCrossThreadMessage(child.id, input.sender, opts.prompt, "delegation")
        .catch((error: Error) => {
          delegationStmts.finish(child.id, "failed", error.message);
        });
    }
    return briefThread(child, input.sender.id);
  }
  const job = remoteJobs.get(input.threadId);
  if (!job || job.serverId !== null || (sourceId && !fleetPeers.owns(input.threadId, sourceId))) {
    if (input.action === "status")
      return {
        status: "interrupted",
        result: "Remote worker no longer exists.",
        startedAt: null,
        finishedAt: Date.now(),
      };
    throw new Error("Unknown remote worker.");
  }
  const thread = threadStmts.get(input.threadId);
  if (input.action === "status") return job;
  if (!thread || thread.archivedAt !== null) throw new Error("Remote worker unavailable.");
  if (input.action === "interrupt") {
    threadSessions.interrupt(thread.id);
    return { interrupted: thread.id };
  }
  if (input.action === "send")
    return {
      delivery: await threads.sendCrossThreadMessage(thread.id, input.sender, input.message),
      threadId: thread.id,
    };
  if (input.action === "wait") {
    await threadSessions.whenIdle(thread.id, AbortSignal.timeout(input.seconds * 1000));
    const chat = threadSessions.getChat(thread.id);
    return {
      threadId: thread.id,
      title: thread.title,
      busy: threadSessions.isBusy(thread.id),
      reply: lastReply(chat),
      lastError: chat.lastError,
      status: statusOf(threadStmts.get(thread.id) ?? thread),
    };
  }
  const chat = threadSessions.getChat(thread.id);
  return {
    ...briefThread(thread, job.parentId),
    delegation: job,
    turns: recentTurns(chat, input.turns ?? 3),
    lastError: chat.lastError,
    plan: chat.plan,
    tasks: taskStmts.listByThread(thread.id).map(briefTask),
  };
}
