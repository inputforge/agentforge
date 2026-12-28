import { threadArtifacts } from "./fileArtifacts.ts";
import type { ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";

import { ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk/unstable";
import type {
  McpRequestHandler,
  McpServer,
  McpServerRegistration,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate,
} from "@agentclientprotocol/sdk/unstable";

import { parsePlan } from "@agentforge/common/planParse";
import type {
  AcpToolCall,
  AcpUserMessage,
  AgentConfigChoice,
  DecisionResponseMetadata,
  PromptOrigin,
  PromptOptions,
  Thread,
  ThreadChatState,
} from "@agentforge/common/types";
import { delegationStmts, initiativeActivityStmts, threadStmts } from "../db/index.ts";
import { broadcastNotification } from "../api/broadcast.ts";
import { errorMeta, logger } from "../lib/logger.ts";
import { AcpConnection } from "./acpConnection.ts";
import { CONFIG_CATEGORIES, readAgentConfig } from "./agentConfig.ts";
import {
  terminateAgentProcess,
  pickNarrowestAllow,
  pickReject,
  spawnAgentProcess,
} from "./agentProcess.ts";
import { claudeSessionMeta } from "./claudeAcpChannel.ts";
import { detailInput, extractDiffs, summarizeInput, summarizeResult } from "./toolCallSummary.ts";
import { promptWithAttachments } from "./promptAttachments.ts";
import { taskService } from "./TaskService.ts";
import {
  activityThread,
  initiativeIdForThread,
  recordInitiativeActivity,
} from "./initiativeActivity.ts";
import { roleInstructions } from "./initiativePrompts.ts";
import { lastReply, decisionResponsePrompt, promptForAgent } from "./threadMessages.ts";

const log = logger.child("threads");

/** Accepted by claude-agent-acp's `session/set_mode` (verified against a live session). */
const PLAN_MODE_ID = "plan";
const DEFAULT_MODE_ID = "default";

/**
 * The optionId claude-agent-acp gives "No, keep planning" on `ExitPlanMode`. Its presence is
 * how an ExitPlanMode request is recognised: no other request offers a mode as an option.
 */
const KEEP_PLANNING_OPTION_ID = "plan";

const MINUTE_MS = 60_000;
const DEFAULT_IDLE_COMPACT_MINUTES = 4;
// The shortest standard provider cache window is five minutes. Leave time for the
// adapter to reach the provider, including when a timer fires late after system sleep.
const COMPACT_CACHE_CUTOFF_MS = 4.5 * MINUTE_MS;
const COMPACT_COMMAND = "/compact";

function idleCompactDelay(): number {
  const value = process.env.AGENTFORGE_IDLE_COMPACT_MINUTES?.trim();
  const minutes = Number(value || DEFAULT_IDLE_COMPACT_MINUTES);
  if (Number.isFinite(minutes) && minutes >= 0 && minutes <= DEFAULT_IDLE_COMPACT_MINUTES) {
    return minutes * MINUTE_MS;
  }
  log.warn("invalid AGENTFORGE_IDLE_COMPACT_MINUTES; using default", { value });
  return DEFAULT_IDLE_COMPACT_MINUTES * MINUTE_MS;
}

interface ExitPlanModeInput {
  plan?: string;
}

interface SessionPromptOptions extends Omit<PromptOptions, "delivery"> {
  origin: PromptOrigin;
  decisionResponse?: DecisionResponseMetadata;
  delivery?: PromptOptions["delivery"] | "steer-only";
}

interface PendingPrompt extends SessionPromptOptions {
  text: string;
  clientId?: string;
}

interface Session {
  threadId: string;
  cwd: string;
  proc: ChildProcess;
  connection: AcpConnection;
  sessionId: string | null;
  state: ThreadChatState;
  planMode: boolean;
  /** Set once we stop caring about this process: killed, or already dead. */
  finalized: boolean;
  /** `session/load` replays history as updates; we already have it, so they are dropped. */
  replaying: boolean;
  turn: Promise<void> | null;
  turnCancelled: boolean;
  compacting: boolean;
  compactTimer: ReturnType<typeof setTimeout> | undefined;
  compactSessionIds: Set<string>;
  pending: PendingPrompt[];
  supportsImages: boolean;
  /** The agent takes `_session/steering`: a message can join the running turn. */
  supportsSteering: boolean;
  activeMessageId: string | null;
  messageSeq: number;
  eventSeq: number;
  toolServer: { registration: McpServerRegistration; close: () => Promise<void> } | null;
}

/** The `agentforge` MCP server served to one thread's agent. */
export interface AgentTools {
  name: string;
  handler: McpRequestHandler;
  close(): Promise<void>;
}

export type AgentToolsFactory = (thread: Thread) => AgentTools;

export interface StartOptions {
  /** Start a new session that continues this one's transcript (used when the cwd moves). */
  forkFrom?: string;
}

function initialState(threadId: string): ThreadChatState {
  return {
    lastError: null,
    messages: [],
    plan: null,
    queued: [],
    sessionId: null,
    status: "idle",
    threadId,
    toolCalls: [],
    updatedAt: Date.now(),
    userMessages: [],
  };
}

function cloneState(state: ThreadChatState): ThreadChatState {
  return {
    ...state,
    messages: [...state.messages],
    queued: [...state.queued],
    toolCalls: [...state.toolCalls],
    userMessages: [...state.userMessages],
  };
}

function upsertById<T extends { id: string }>(arr: T[], next: T): T[] {
  const i = arr.findIndex((x) => x.id === next.id);
  if (i === -1) {
    return [...arr, next];
  }
  const clone = [...arr];
  clone[i] = next;
  return clone;
}

/** The highest timeline position in use, so a restarted session keeps counting after it. */
function lastSeq(state: ThreadChatState): number {
  return Math.max(
    0,
    ...[...state.messages, ...state.toolCalls, ...state.userMessages].map((item) => item.seq ?? 0),
  );
}

/** Keep file names in history. Attachment paths and contents stay out of the transcript. */
function appendPrompt(
  state: ThreadChatState,
  seq: number,
  { text, clientId, attachments = [], decisionResponse, origin }: PendingPrompt,
): AcpUserMessage {
  const message: AcpUserMessage = {
    id: clientId ?? `user-${Date.now()}-${state.userMessages.length}`,
    seq,
    origin,
    userText: text,
    ...(attachments.length > 0 && { attachments: attachments.map(({ name }) => name) }),
    ...(clientId && { clientId }),
    ...(decisionResponse && { decisionResponse }),
  };
  state.userMessages = upsertById(state.userMessages, message);
  return message;
}

function loadPersistedState(threadId: string): ThreadChatState | null {
  const raw = threadStmts.loadChatState(threadId);
  if (!raw) {
    return null;
  }
  try {
    return { ...initialState(threadId), ...(JSON.parse(raw) as Partial<ThreadChatState>) };
  } catch {
    return null;
  }
}

function broadcastThread(threadId: string): void {
  const thread = threadStmts.get(threadId);
  if (thread?.parentThreadId) {
    broadcastNotification({ type: "delegations-updated", parentId: thread.parentThreadId });
  }
  if (thread && thread.lifetime !== "disposable" && thread.archivedAt === null) {
    broadcastNotification({ thread, type: "thread-updated" });
  }
}

/**
 * One ACP agent process per thread, started on demand and kept alive between turns.
 *
 * Prompts never interrupt a running turn: they queue and run when it ends. That is what
 * lets a board drag ("work on this task") be fire-and-forget.
 */
class ThreadSessionManager {
  private sessions = new Map<string, Session>();
  private starting = new Map<string, Promise<Session>>();
  // Bridge the gap between ensure() settling and send() starting its turn.
  private admitting = new Map<string, number>();
  /** Last known chat state of threads without a live process. */
  private idleStates = new Map<string, ThreadChatState>();
  private idleListeners = new Map<string, Set<() => void>>();
  private toolsFactory: AgentToolsFactory | null = null;

  /**
   * Injected at boot rather than imported: the tools drive ThreadService, which itself
   * depends on this manager.
   */
  provideTools(factory: AgentToolsFactory): void {
    this.toolsFactory = factory;
  }

  getChat(threadId: string): ThreadChatState {
    const live = this.sessions.get(threadId);
    if (live) {
      return cloneState(live.state);
    }
    return cloneState(this.storedState(threadId));
  }

  searchChat(id: string, needle: string): string | undefined {
    // Searching history should not populate the idle cache with every conversation.
    const chat = this.sessions.get(id)?.state ?? this.idleStates.get(id) ?? loadPersistedState(id);
    return (
      chat?.messages.findLast((m) => m.text.toLowerCase().includes(needle))?.text ??
      chat?.userMessages.findLast((m) => m.userText.toLowerCase().includes(needle))?.userText
    );
  }

  isLive(threadId: string): boolean {
    return this.sessions.has(threadId);
  }

  /**
   * Starting or mid-turn. Queued prompts need no check of their own: endTurn starts the next
   * one synchronously, so a queue is never pending without a turn.
   */
  isBusy(threadId: string): boolean {
    return (
      this.admitting.has(threadId) ||
      this.starting.has(threadId) ||
      this.sessions.get(threadId)?.turn != null
    );
  }

  /** Resolves once the thread has no turn running or queued, or the caller stops waiting. */
  whenIdle(threadId: string, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted || !this.isBusy(threadId)) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let listeners = this.idleListeners.get(threadId);
      if (!listeners) {
        listeners = new Set();
        this.idleListeners.set(threadId, listeners);
      }
      const done = () => {
        signal?.removeEventListener("abort", done);
        listeners.delete(done);
        if (!listeners.size) this.idleListeners.delete(threadId);
        resolve();
      };
      listeners.add(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  liveThreadIds(): string[] {
    return [...this.sessions.keys()];
  }

  async config(thread: Thread) {
    return (await this.ensure(thread)).state.config ?? null;
  }

  /** Remember a new thread's settings for when its agent starts. */
  setInitialConfig(threadId: string, config: AgentConfigChoice): void {
    const state = this.storedState(threadId);
    state.preferredConfig = config;
    threadStmts.saveChatState(threadId, JSON.stringify(state));
  }

  /**
   * Send a prompt, starting the agent if needed. Behind a running turn it is steered into
   * that turn when asked and supported. Cross-thread messages require steering while busy.
   */
  async send(
    thread: Thread,
    text: string,
    clientId: string | undefined,
    options: SessionPromptOptions,
  ): Promise<"started" | "steered" | "queued"> {
    if (
      thread.lifetime === "disposable" &&
      !(options.origin.kind === "agent" && options.origin.action === "delegation") &&
      options.delivery !== "steer-only"
    ) {
      throw new Error("Disposable subagents only accept one prompt.");
    }
    this.admitting.set(thread.id, (this.admitting.get(thread.id) ?? 0) + 1);
    try {
      delegationStmts.start(thread.id);
      const prompt = { ...options, clientId, text };
      // A new thread is returned to the client before its provider has started.
      // Save the opening message now so a failed launch still leaves a usable transcript.
      const recorded =
        !this.sessions.has(thread.id) && !this.starting.has(thread.id) && !prompt.decisionResponse;
      if (recorded) {
        const state = this.storedState(thread.id);
        appendPrompt(state, lastSeq(state) + 1, prompt);
        state.status = "running";
        state.lastError = null;
        state.updatedAt = Date.now();
        threadStmts.saveChatState(thread.id, JSON.stringify(state));
        threadStmts.setStatus(thread.id, "running");
        broadcastThread(thread.id);
        broadcastNotification({
          state: cloneState(state),
          threadId: thread.id,
          type: "chat-updated",
        });
      }
      const session = await this.ensure(thread);
      if (session.finalized) throw new Error("The session was stopped.");
      if (
        session.turn &&
        !session.compacting &&
        (prompt.delivery === "steer" || prompt.delivery === "steer-only") &&
        session.supportsSteering &&
        (await this.steer(session, prompt))
      ) {
        return "steered";
      }
      if (session.turn) {
        if (prompt.delivery === "steer-only") {
          throw new Error(
            "The receiving agent could not accept steering. Try again when it is idle.",
          );
        }
        session.pending.push(prompt);
        this.push(session);
        return "queued";
      }
      if (
        session.finalized ||
        (thread.lifetime === "disposable" && options.delivery === "steer-only")
      ) {
        throw new Error("This session is closed or cannot start a follow-up turn.");
      }
      this.startTurn(session, prompt, recorded);
      return "started";
    } finally {
      const count = this.admitting.get(thread.id)! - 1;
      if (count) this.admitting.set(thread.id, count);
      else this.admitting.delete(thread.id);
      this.settle(thread.id);
    }
  }

  isDecisionQueued(threadId: string, decisionId: string): boolean {
    return (
      this.sessions
        .get(threadId)
        ?.pending.some((prompt) => prompt.decisionResponse?.decisionId === decisionId) ?? false
    );
  }

  /** Stop the running turn and drop anything queued behind it. */
  interrupt(threadId: string): void {
    const session = this.sessions.get(threadId);
    if (!session) return;
    if (this.starting.has(threadId) || threadStmts.get(threadId)?.lifetime === "disposable") {
      void this.stop(threadId, "cancelled");
      return;
    }
    if (!session.sessionId || !session.turn) return;
    clearTimeout(session.compactTimer);
    session.compactTimer = undefined;
    session.pending = [];
    session.turnCancelled = true;
    this.push(session);
    void session.connection.cancel({ sessionId: session.sessionId });
  }

  /** Leave plan mode so the agent may edit. Takes effect on the live session immediately. */
  async exitPlanMode(threadId: string): Promise<void> {
    const session = this.sessions.get(threadId);
    if (!session?.sessionId) {
      return;
    }
    session.planMode = false;
    await session.connection.setSessionMode({
      modeId: DEFAULT_MODE_ID,
      sessionId: session.sessionId,
    });
  }

  /** Kill the agent process. Resolves once it has exited, or after a grace period. */
  stop(
    threadId: string,
    reason: "interrupted" | "cancelled" | "discarded" = "interrupted",
  ): Promise<void> {
    const session = this.sessions.get(threadId);
    if (reason === "cancelled") {
      this.completeDelegation(threadId, reason, session?.state ?? initialState(threadId));
    } else if (reason === "discarded") {
      // Removing a project or closing the owner of a disposable worker must
      // never relaunch that owner to deliver a cancellation.
      delegationStmts.finish(threadId, "cancelled", null);
    } else if (session?.state.status === "running") {
      // Loading provider settings on an idle child does not start its assignment.
      delegationStmts.finish(threadId, "interrupted", null);
      session.state.lastError = "Interrupted: the agent stopped before this turn finished.";
    }
    if (!session) {
      return Promise.resolve();
    }
    session.pending = [];
    session.state.queued = [];
    if (session.state.status === "running") {
      session.state.status = "idle";
    }
    this.finalize(session);
    this.push(session);
    const exited = terminateAgentProcess(session.proc);
    if (threadStmts.get(threadId)?.status === "running") {
      threadStmts.setStatus(threadId, "idle");
      broadcastThread(threadId);
    }
    return exited;
  }

  /** Restart the agent on a (possibly new) cwd, keeping the conversation. */
  async restart(thread: Thread, options: StartOptions = {}): Promise<void> {
    await this.stop(thread.id);
    // close_agent may have archived the thread while its old process was exiting.
    const current = threadStmts.get(thread.id);
    if (!current || current.archivedAt !== null) {
      throw new Error("The thread was closed before the agent could restart.");
    }
    await this.ensure(current, options);
  }

  /** Forget a thread entirely: kill its agent and drop cached state. */
  async discard(threadId: string): Promise<void> {
    await this.stop(threadId, "discarded");
    this.idleStates.delete(threadId);
  }

  /**
   * Boot-time recovery for threads that were mid-turn when the app stopped. Their process
   * is gone; the conversation survives and resumes on the next prompt.
   */
  recoverInterrupted(thread: Thread): void {
    const state = this.storedState(thread.id);
    state.status = "idle";
    state.queued = [];
    state.lastError = "Interrupted: AgentForge quit while this turn was running.";
    this.idleStates.set(thread.id, state);
    threadStmts.saveChatState(thread.id, JSON.stringify(state));
    threadStmts.setStatus(thread.id, "idle");
  }

  async shutdown(budgetMs: number): Promise<void> {
    const stops = this.liveThreadIds().map((id) =>
      this.stop(id).catch((error: Error) => log.warn("stop failed", { id, ...errorMeta(error) })),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.allSettled(stops),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, budgetMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  // ─── Process lifecycle ──────────────────────────────────────────────────────

  private ensure(thread: Thread, options: StartOptions = {}): Promise<Session> {
    let pending = this.starting.get(thread.id);
    if (pending) {
      return pending;
    }
    const live = this.sessions.get(thread.id);
    if (live) {
      return Promise.resolve(live);
    }
    pending = this.start(thread, options).finally(() => {
      this.starting.delete(thread.id);
      this.settle(thread.id);
    });
    this.starting.set(thread.id, pending);
    return pending;
  }

  private async start(thread: Thread, options: StartOptions): Promise<Session> {
    const state = this.storedState(thread.id);
    state.lastError = null;

    let proc: ChildProcess;
    try {
      proc = spawnAgentProcess(thread.agentType, thread.command, thread.cwd);
    } catch (error) {
      this.fail(thread.id, state, error as Error);
      throw error;
    }

    const stream = ndJsonStream(Writable.toWeb(proc.stdin!), Readable.toWeb(proc.stdout!));
    const session: Session = {
      activeMessageId: null,
      compacting: false,
      compactSessionIds: new Set(),
      compactTimer: undefined,
      connection: null as unknown as AcpConnection,
      cwd: thread.cwd,
      eventSeq: lastSeq(state),
      finalized: false,
      messageSeq: state.messages.length,
      pending: [],
      planMode: thread.planMode,
      proc,
      replaying: false,
      sessionId: thread.sessionId,
      state,
      supportsImages: false,
      supportsSteering: false,
      toolServer: null,
      threadId: thread.id,
      turn: null,
      turnCancelled: false,
    };
    session.connection = new AcpConnection(stream, {
      requestPermission: (params) => Promise.resolve(this.answerPermission(session, params)),
      sessionUpdate: (params) => {
        if (params.update.sessionUpdate === "available_commands_update") {
          if (params.update.availableCommands.some(({ name }) => name === "compact")) {
            session.compactSessionIds.add(params.sessionId);
          } else {
            session.compactSessionIds.delete(params.sessionId);
          }
        } else if (
          params.update.sessionUpdate !== "config_option_update" ||
          params.sessionId === session.sessionId
        ) {
          this.handleUpdate(session, params.update);
        }
        return Promise.resolve();
      },
    });
    this.sessions.set(thread.id, session);
    this.idleStates.delete(thread.id);

    proc.stderr?.on("data", (chunk: Buffer) => {
      log.debug("agent stderr", {
        text: chunk.toString("utf8").slice(0, 500),
        threadId: thread.id,
      });
    });
    proc.on("error", (error) => this.onProcessGone(session, error.message));
    proc.on("close", (code) => this.onProcessGone(session, `Agent exited (code ${code ?? "?"})`));

    try {
      await this.openSession(session, thread, options);
    } catch (error) {
      // Explicit cancellation or an earlier process exit already recorded a result.
      if (session.finalized) throw error;
      log.error("agent session failed to start", { threadId: thread.id, ...errorMeta(error) });
      this.finalize(session);
      void terminateAgentProcess(proc);
      this.fail(thread.id, session.state, error as Error);
      throw error;
    }
    return session;
  }

  private async openSession(session: Session, thread: Thread, options: StartOptions) {
    const { connection } = session;
    const init = await connection.initialize({
      clientCapabilities: {},
      protocolVersion: PROTOCOL_VERSION,
    });
    if (session.finalized) throw new Error("The session was stopped.");

    session.supportsImages = init.agentCapabilities?.promptCapabilities?.image === true;
    // oxlint-disable-next-line no-underscore-dangle -- ACP's extension field is named `_meta`.
    const steering = (init._meta as { steering?: { supported?: boolean } } | null | undefined)
      ?.steering;
    session.supportsSteering = steering?.supported === true;
    session.state.steerable = session.supportsSteering;
    const mcpServers: McpServer[] = [];
    if (init.agentCapabilities?.mcpCapabilities?.acp && this.toolsFactory) {
      const tools = this.toolsFactory(thread);
      const registration = connection.registerMcpServer(tools.name, tools.handler);
      session.toolServer = { close: () => tools.close(), registration };
      mcpServers.push({ ...registration.declaration, type: "acp" });
    }
    session.state.agentforgeTools = !!session.toolServer;
    if (thread.initiative && !session.toolServer) {
      throw new Error(
        "This agent does not support the AgentForge tools required for coordination. Choose an agent with MCP over ACP support.",
      );
    }
    // Cross-thread work goes through the agentforge tools, so the agent's own subagent
    // tools are withdrawn — but only when the replacement is actually being served.
    const meta =
      thread.agentType === "claude-code" && session.toolServer ? claudeSessionMeta() : undefined;

    const cwd = thread.cwd;
    const canFork = init.agentCapabilities?.sessionCapabilities?.fork != null;
    const tryOpen = async () => {
      if (options.forkFrom && canFork) {
        try {
          return await connection.forkSession({
            _meta: meta,
            cwd,
            mcpServers,
            sessionId: options.forkFrom,
          });
        } catch (error) {
          log.warn("fork failed; starting fresh", { threadId: thread.id, ...errorMeta(error) });
        }
      }
      if (
        !options.forkFrom &&
        thread.sessionId &&
        init.agentCapabilities?.sessionCapabilities?.resume
      ) {
        try {
          const response = await connection.resumeSession({
            _meta: meta,
            cwd,
            mcpServers,
            sessionId: thread.sessionId,
          });
          return { ...response, sessionId: thread.sessionId };
        } catch (error) {
          log.warn("resume failed", { threadId: thread.id, ...errorMeta(error) });
        }
      }
      const loadId = options.forkFrom ?? thread.sessionId;
      if (loadId && init.agentCapabilities?.loadSession) {
        session.replaying = true;
        try {
          const response = await connection.loadSession({
            _meta: meta,
            cwd,
            mcpServers,
            sessionId: loadId,
          });
          return { ...response, sessionId: loadId };
        } catch (error) {
          log.warn("load failed; starting fresh", { threadId: thread.id, ...errorMeta(error) });
        } finally {
          session.replaying = false;
        }
      }
      if (options.forkFrom) {
        broadcastNotification({
          notification: {
            message: `"${thread.title}" moved, but its agent could not bring its memory along. It sees only what you send from now on.`,
            threadId: thread.id,
            type: "error",
          },
          type: "notification",
        });
      }
      return connection.newSession({ _meta: meta, cwd, mcpServers });
    };

    const { sessionId, configOptions } = await tryOpen();
    if (session.finalized) throw new Error("The session was stopped.");
    this.updateConfig(session, configOptions);
    session.sessionId = sessionId;
    session.state.sessionId = sessionId;
    threadStmts.setSessionId(thread.id, sessionId);

    if (session.planMode) {
      // Before any prompt: one turn outside plan mode could already have edited the repo.
      await connection.setSessionMode({ modeId: PLAN_MODE_ID, sessionId });
      if (session.finalized) throw new Error("The session was stopped.");
    }
    log.info("agent session ready", { mcp: mcpServers.length > 0, sessionId, threadId: thread.id });
    this.push(session);
  }

  private onProcessGone(session: Session, reason: string): void {
    if (session.finalized) {
      return;
    }
    session.pending = [];
    session.state.queued = [];
    this.finalize(session);
    this.fail(session.threadId, session.state, new Error(reason));
  }

  /** Detach a session from the manager. Its state becomes the idle state. */
  private finalize(session: Session): void {
    if (session.finalized) {
      return;
    }
    session.finalized = true;
    clearTimeout(session.compactTimer);
    session.turn = null;
    this.sessions.delete(session.threadId);
    this.idleStates.set(session.threadId, session.state);
    threadStmts.saveChatState(session.threadId, JSON.stringify(session.state));
    void session.toolServer?.registration.dispose();
    void session.toolServer?.close();
    this.settle(session.threadId);
  }

  private settle(threadId: string): void {
    const listeners = this.idleListeners.get(threadId);
    if (!listeners || this.isBusy(threadId)) {
      return;
    }
    for (const done of listeners) {
      done();
    }
  }

  private completeDelegation(
    id: string,
    status: "completed" | "failed" | "cancelled",
    state: ThreadChatState,
  ): boolean {
    const result =
      status === "failed"
        ? (state.lastError ?? "Agent failed")
        : status === "completed"
          ? lastReply(state)
          : null;
    const record = delegationStmts.finish(id, status, result);
    if (!record) return false;
    const child = threadStmts.get(id);
    broadcastNotification({ type: "delegations-updated", parentId: record.parentId });
    const parent = threadStmts.get(record.parentId);
    if (!parent || parent.archivedAt !== null) return false;
    const origin: PromptOrigin = {
      kind: "agent",
      action: "result",
      sender: { id, title: child?.title ?? record.kind },
      outcome: status,
      artifacts: threadArtifacts(id),
    };
    const body =
      result ||
      (status === "cancelled" ? "The subagent was stopped." : "The subagent returned no text.");
    void this.send(parent, body, undefined, { origin, delivery: "queue" }).catch((error: Error) =>
      log.warn("Delegation notification failed", { threadId: id, ...errorMeta(error) }),
    );
    return true;
  }

  private fail(threadId: string, state: ThreadChatState, error: Error): void {
    state.status = "failed";
    state.lastError = error.message;
    state.updatedAt = Date.now();
    threadStmts.saveChatState(threadId, JSON.stringify(state));
    broadcastNotification({ state: cloneState(state), threadId, type: "chat-updated" });
    threadStmts.setStatus(threadId, "error");
    this.completeDelegation(threadId, "failed", state);
    broadcastThread(threadId);
    const thread = threadStmts.get(threadId);
    if (thread && thread.archivedAt === null) {
      broadcastNotification({
        notification: {
          message: `"${thread.title}" stopped: ${error.message}`,
          threadId,
          type: "error",
        },
        type: "notification",
      });
    }
  }

  // ─── Turns ──────────────────────────────────────────────────────────────────

  private updateConfig(session: Session, config: Parameters<typeof readAgentConfig>[0]): void {
    session.state.config = readAgentConfig(config, session.planMode);
  }

  /**
   * Set the chosen settings before a turn. Category order matters: the model decides which
   * reasoning levels exist, so it goes first. A value the agent no longer offers (an effort
   * level the new model lacks) is dropped rather than failing the turn.
   */
  private async applyConfig(
    session: Session,
    sessionId: string,
    choice: AgentConfigChoice,
  ): Promise<void> {
    const applied: AgentConfigChoice = {};
    for (const category of CONFIG_CATEGORIES) {
      const options = (session.state.config ?? []).filter((o) => o.category === category);
      for (const option of options) {
        const value = choice[option.id];
        if (value === undefined || !option.choices.some(({ id }) => id === value)) {
          continue;
        }
        applied[option.id] = value;
        if (option.current !== value) {
          // Sequential on purpose: each answer can change which values the next option offers.
          // oxlint-disable-next-line no-await-in-loop
          const { configOptions } = await session.connection.setSessionConfigOption({
            configId: option.id,
            sessionId,
            value,
          });
          this.updateConfig(session, configOptions);
        }
      }
    }
    session.state.preferredConfig = applied;
    this.push(session);
  }

  /** Puts a prompt on the timeline where it is sent; agent output after it is a new message. */
  private recordPrompt(session: Session, prompt: PendingPrompt): AcpUserMessage {
    const { state } = session;
    session.activeMessageId = null;
    const message = appendPrompt(state, (session.eventSeq += 1), prompt);
    this.push(session);
    threadStmts.saveChatState(session.threadId, JSON.stringify(state));
    return message;
  }

  /**
   * Injects a prompt into the running turn. It is recorded first, so the agent's answer,
   * which can start streaming before the request returns, lands after it. False, with the
   * record withdrawn, when the agent took no steer.
   */
  private async steer(session: Session, pending: PendingPrompt): Promise<boolean> {
    const { sessionId, state } = session;
    if (!sessionId) {
      return false;
    }
    const prompt = await promptWithAttachments(
      promptForAgent(pending.text, pending.origin),
      pending.attachments ?? [],
      session.supportsImages,
    );
    if (!session.turn || session.compacting || session.finalized) {
      return false;
    }
    const message = this.recordPrompt(session, pending);
    let outcome: string;
    try {
      ({ outcome } = await session.connection.steer({ prompt, sessionId }));
    } catch (error) {
      log.warn("steer failed", { threadId: session.threadId, ...errorMeta(error) });
      outcome = "failed";
    }
    if (outcome === "injected") {
      return true;
    }
    state.userMessages = state.userMessages.filter((m) => m.id !== message.id);
    this.push(session);
    threadStmts.saveChatState(session.threadId, JSON.stringify(state));
    return false;
  }

  private startTurn(session: Session, pending: PendingPrompt, recorded = false): void {
    const { text, attachments = [], config, decisionResponse, origin } = pending;
    const sessionId = session.sessionId;
    if (!sessionId) {
      throw new Error("agent session is not ready");
    }
    clearTimeout(session.compactTimer);
    session.compactTimer = undefined;
    const { state } = session;
    const thread = threadStmts.get(session.threadId);
    state.status = "running";
    state.lastError = null;
    session.turnCancelled = false;
    if (!recorded) this.recordPrompt(session, pending);
    if (decisionResponse && thread?.initiative) {
      recordInitiativeActivity(
        {
          ...activityThread(thread),
          author: "You",
          body: `${decisionResponse.question}\n\n${text}`,
          coordinatorId: thread.id,
          kind: "decision-answered",
        },
        () => threadStmts.clearAnsweredDecision(thread.id, decisionResponse.decisionId),
      );
    }
    threadStmts.setStatus(session.threadId, "running");
    broadcastThread(session.threadId);

    let requestedAt: number | undefined;
    const run = async () => {
      const message = decisionResponse
        ? decisionResponsePrompt(text, decisionResponse)
        : promptForAgent(text, origin);
      const prompt = await promptWithAttachments(message, attachments, session.supportsImages);
      const instructions =
        thread && session.toolServer ? roleInstructions(thread, message) : undefined;
      if (instructions && thread) {
        const initiativeId = initiativeIdForThread(thread);
        const hasHandoff =
          initiativeId &&
          initiativeActivityStmts.pending(initiativeId, thread.id, undefined, 1).length > 0;
        const handoffHint = hasHandoff
          ? "\nCall list_initiative_activity with pendingForMe: true. Use acknowledge_initiative_handoff when you take responsibility for an item."
          : "";
        prompt.unshift({ type: "text", text: instructions + handoffHint });
      }
      if (session.finalized || session.turnCancelled) {
        return "cancelled";
      }
      const choice = { ...state.preferredConfig, ...config };
      if (Object.keys(choice).length > 0) {
        await this.applyConfig(session, sessionId, choice);
      }
      if (session.finalized || session.turnCancelled) {
        return "cancelled";
      }
      if (text.trim() !== COMPACT_COMMAND) {
        requestedAt = Date.now();
      }
      return (await session.connection.prompt({ prompt, sessionId })).stopReason;
    };

    session.turn = run().then(
      (stopReason) => this.endTurn(session, stopReason, null, requestedAt),
      (error: Error) => this.endTurn(session, "error", error),
    );
  }

  private endTurn(
    session: Session,
    stopReason: string,
    error: Error | null,
    requestedAt?: number,
  ): void {
    if (session.finalized) {
      return;
    }
    session.turn = null;
    const { state, activeMessageId } = session;
    session.activeMessageId = null;

    // A turn can immediately hand off to the next queued prompt. Record timing
    // on its own reply before the next prompt starts, including automatic turns.
    if (activeMessageId && requestedAt !== undefined && stopReason === "end_turn") {
      const completedAt = Date.now();
      const durationMs = Math.max(0, completedAt - requestedAt);
      state.messages = state.messages.map((message) =>
        message.id === activeMessageId ? { ...message, completedAt, durationMs } : message,
      );
    }

    if (!error) {
      const next = session.pending.shift();
      if (next) {
        this.startTurn(session, next);
        return;
      }
    }

    const cancelled = stopReason === "cancelled";
    const ok = stopReason === "end_turn" || stopReason === "max_tokens" || cancelled;
    state.status = ok ? "completed" : "failed";
    if (error) {
      // Pending decision answers can be submitted again after the failed turn.
      session.pending = session.pending.filter((prompt) => !prompt.decisionResponse);
      state.lastError = error.message;
      log.error("prompt failed", { threadId: session.threadId, ...errorMeta(error) });
    } else if (!ok) {
      state.lastError = `The agent stopped: ${stopReason}`;
    }
    this.push(session);
    threadStmts.saveChatState(session.threadId, JSON.stringify(state));
    threadStmts.setStatus(session.threadId, ok ? "idle" : "error");
    if (ok && !cancelled && requestedAt !== undefined) {
      this.scheduleCompaction(session, requestedAt);
    }
    const reportedToParent = this.completeDelegation(
      session.threadId,
      cancelled || session.turnCancelled ? "cancelled" : ok ? "completed" : "failed",
      state,
    );
    this.settle(session.threadId);
    const thread = threadStmts.get(session.threadId);
    if (thread?.lifetime === "disposable") {
      this.finalize(session);
      this.idleStates.delete(thread.id);
      void terminateAgentProcess(session.proc);
      return;
    }
    // A successful assignment has already notified its owner. Follow-up turns
    // addressed by the user are ordinary conversations again.
    const needsNotification = !cancelled && ((!reportedToParent && !thread?.assignment) || !ok);
    if (needsNotification) {
      threadStmts.setUnread(session.threadId, true);
    }
    broadcastThread(session.threadId);

    if (thread && needsNotification) {
      broadcastNotification({
        notification: {
          message: ok ? `"${thread.title}" is waiting for you` : `"${thread.title}" failed`,
          threadId: thread.id,
          type: ok ? "agent-done" : "error",
        },
        type: "notification",
      });
    }
  }

  private scheduleCompaction(session: Session, requestedAt: number): void {
    const delay = idleCompactDelay();
    const cacheCutoff = requestedAt + COMPACT_CACHE_CUTOFF_MS;
    if (delay === 0 || Date.now() >= cacheCutoff) {
      return;
    }
    session.compactTimer = setTimeout(
      () => {
        session.compactTimer = undefined;
        const { sessionId } = session;
        if (
          !sessionId ||
          session.finalized ||
          session.turn ||
          Date.now() >= cacheCutoff ||
          !session.compactSessionIds.has(sessionId)
        ) {
          return;
        }
        session.compacting = true;
        session.turn = this.compact(session, sessionId).finally(() => {
          if (session.finalized) {
            return;
          }
          session.compacting = false;
          session.turn = null;
          const next = session.pending.shift();
          if (next) {
            this.startTurn(session, next);
          } else {
            this.settle(session.threadId);
          }
        });
      },
      Math.max(0, requestedAt + delay - Date.now()),
    );
    session.compactTimer.unref();
  }

  private async compact(session: Session, sessionId: string): Promise<void> {
    const { threadId } = session;
    try {
      const { stopReason } = await session.connection.prompt({
        prompt: [{ text: COMPACT_COMMAND, type: "text" }],
        sessionId,
      });
      if (stopReason !== "end_turn" && stopReason !== "cancelled") {
        log.warn("idle compaction stopped", { stopReason, threadId });
      }
    } catch (error) {
      if (!session.finalized) {
        log.warn("idle compaction failed", { threadId, ...errorMeta(error) });
      }
    }
  }

  // ─── Agent → client ─────────────────────────────────────────────────────────

  private answerPermission(
    session: Session,
    params: RequestPermissionRequest,
  ): RequestPermissionResponse {
    if (session.compacting) {
      return { outcome: { outcome: "cancelled" } };
    }
    if (session.planMode) {
      if (params.options.some((o) => o.optionId === KEEP_PLANNING_OPTION_ID)) {
        this.capturePlan(session, params);
        return { outcome: { optionId: KEEP_PLANNING_OPTION_ID, outcome: "selected" } };
      }
      // Plan mode runs in the user's real checkout: anything asking permission wants to act.
      const reject = pickReject(params.options);
      return reject
        ? { outcome: { optionId: reject.optionId, outcome: "selected" } }
        : { outcome: { outcome: "cancelled" } };
    }

    const allow = pickNarrowestAllow(params.options);
    if (allow) {
      return { outcome: { optionId: allow.optionId, outcome: "selected" } };
    }
    // Every allow was a mode escalation. Refuse rather than hand over bypassPermissions.
    log.warn("no narrow allow option offered; rejecting", {
      offered: params.options.map((o) => `${o.kind}:${o.optionId}`),
      threadId: session.threadId,
    });
    const reject = pickReject(params.options);
    return reject
      ? { outcome: { optionId: reject.optionId, outcome: "selected" } }
      : { outcome: { outcome: "cancelled" } };
  }

  /** ExitPlanMode carries the plan; it becomes the thread's plan and its plan tasks. */
  private capturePlan(session: Session, params: RequestPermissionRequest): void {
    const plan = (params.toolCall.rawInput as ExitPlanModeInput | undefined)?.plan;
    if (!plan) {
      log.warn("ExitPlanMode carried no plan", { threadId: session.threadId });
      return;
    }
    session.state.plan = plan;
    this.push(session);
    const { units } = parsePlan(plan);
    if (units.length > 0) {
      taskService.replacePlanUnits(session.threadId, units);
    }
    log.info("captured plan", { threadId: session.threadId, units: units.length });
  }

  private handleUpdate(session: Session, update: SessionUpdate): void {
    if (session.replaying || session.finalized || session.compacting) {
      return;
    }
    const { state } = session;
    switch (update.sessionUpdate) {
      case "config_option_update": {
        this.updateConfig(session, update.configOptions);
        break;
      }
      case "agent_message_chunk": {
        if (update.content.type !== "text") {
          return;
        }
        if (!session.activeMessageId) {
          session.activeMessageId = `msg-${session.threadId}-${(session.messageSeq += 1)}`;
          state.messages = [
            ...state.messages,
            { id: session.activeMessageId, seq: (session.eventSeq += 1), text: "" },
          ];
        }
        const id = session.activeMessageId;
        const chunk = update.content.text;
        state.messages = state.messages.map((m) =>
          m.id === id ? { ...m, text: m.text + chunk } : m,
        );
        break;
      }

      case "tool_call": {
        // Close the current text run so tool calls interleave in order.
        session.activeMessageId = null;
        const existing = state.toolCalls.find((t) => t.id === update.toolCallId);
        const diffs = extractDiffs(update) ?? existing?.diffs;
        const call: AcpToolCall = {
          id: update.toolCallId,
          inputSummary: summarizeInput(update.rawInput) ?? existing?.inputSummary ?? null,
          inputDetail: detailInput(update.rawInput) ?? existing?.inputDetail ?? null,
          ...(diffs && { diffs }),
          kind: update.kind ?? "other",
          location: update.locations?.[0]?.path ?? null,
          resultSummary: null,
          seq: existing?.seq ?? (session.eventSeq += 1),
          status: update.status ?? "pending",
          title: update.title,
        };
        state.toolCalls = upsertById(state.toolCalls, call);
        break;
      }

      case "tool_call_update": {
        const resultSummary = summarizeResult(update);
        const inputSummary = summarizeInput(update.rawInput);
        const inputDetail = detailInput(update.rawInput);
        const diffs = extractDiffs(update);
        state.toolCalls = state.toolCalls.map((call) =>
          call.id === update.toolCallId
            ? {
                ...call,
                status: update.status ?? call.status,
                ...(update.title && { title: update.title }),
                ...(update.kind && { kind: update.kind }),
                ...(inputSummary !== null && { inputSummary }),
                ...(inputDetail !== null && { inputDetail }),
                ...(diffs !== null && { diffs }),
                ...(resultSummary !== null && { resultSummary }),
              }
            : call,
        );
        break;
      }

      case "plan": {
        taskService.syncPlan(session.threadId, update.entries);
        return;
      }

      default: {
        return;
      }
    }
    this.push(session);
  }

  // ─── State ──────────────────────────────────────────────────────────────────

  private storedState(threadId: string): ThreadChatState {
    const cached = this.idleStates.get(threadId);
    if (cached) {
      return cached;
    }
    const state = loadPersistedState(threadId) ?? initialState(threadId);
    if (state.status === "running") {
      state.status = "idle";
    }
    state.queued = [];
    delete state.queuedDecisionIds;
    this.idleStates.set(threadId, state);
    return state;
  }

  private push(session: Session): void {
    session.state.queued = session.pending.map(({ text, attachments, origin }) => ({
      origin,
      text: [text, ...(attachments ?? []).map(({ name }) => name)].filter(Boolean).join("\n"),
    }));
    const queuedDecisionIds = session.pending.flatMap(({ decisionResponse }) =>
      decisionResponse ? [decisionResponse.decisionId] : [],
    );
    if (queuedDecisionIds.length > 0) session.state.queuedDecisionIds = queuedDecisionIds;
    else delete session.state.queuedDecisionIds;
    session.state.updatedAt = Date.now();
    broadcastNotification({
      state: cloneState(session.state),
      threadId: session.threadId,
      type: "chat-updated",
    });
  }
}

export const threadSessions = new ThreadSessionManager();
