import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { z } from "zod";

import type {
  CreateThreadInput,
  MoveToWorktreeOptions,
  ServerEvent,
  StartSystemChatInput,
} from "@agentforge/common/rpc";
import { AGENT_TYPES, isProjectThread } from "@agentforge/common/types";
import type {
  AgentConfigChoice,
  AgentType,
  AssignmentReport,
  AssignmentVerification,
  DecisionAnswer,
  DecisionOption,
  DecisionResponseMetadata,
  PromptOrigin,
  PromptOptions,
  ProjectThread,
  Task,
  Thread,
  ThreadMode,
  VerificationReport,
} from "@agentforge/common/types";
import { taskStmts, threadStmts } from "../db/index.ts";
import { errorMeta, logger } from "../lib/logger.ts";
import { buildCommand } from "./agentProcess.ts";
import { gitWatcher } from "./GitWatcher.ts";
import { GitWorktreeManager } from "./GitWorktreeManager.ts";
import { activityThread, handoffFor, recordInitiativeActivity } from "./initiativeActivity.ts";
import { requireProject } from "./ProjectService.ts";
import { validateAttachments } from "./promptAttachments.ts";
import { userTaskDonePrompt, workOnTaskPrompt } from "./TaskService.ts";
import { threadSessions } from "./ThreadSessionManager.ts";

const log = logger.child("thread-service");

const MODES: readonly ThreadMode[] = ["local", "worktree"];
const TITLE_LIMIT = 72;
const decisionAnswerSchema = z.union([
  z.strictObject({ optionId: z.string().min(1) }),
  z.strictObject({ text: z.string().trim().min(1).max(4000) }),
]);

/** The renderer is untrusted: a config choice must map option ids to value ids. */
function validatedConfig(value: unknown): AgentConfigChoice | undefined {
  if (value === undefined) {
    return undefined;
  }
  const valid =
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([id, choice]) => id.trim() && typeof choice === "string" && choice.trim(),
    );
  if (!valid) {
    throw new Error("Choose valid agent settings.");
  }
  return value as AgentConfigChoice;
}

type BroadcastFn = (event: ServerEvent) => void;

interface Delegation {
  coordinatorId: string;
  taskId: string;
  brief: string;
}

export function requireThread(id: string): Thread {
  const thread = typeof id === "string" ? threadStmts.get(id) : null;
  if (!thread) {
    throw new Error("thread not found");
  }
  return thread;
}

function requireLiveThread(id: string): Thread {
  const thread = requireThread(id);
  if (thread.archivedAt !== null) {
    throw new Error("thread is archived");
  }
  return thread;
}

export function requireProjectThread(id: string): ProjectThread {
  const thread = requireThread(id);
  if (!isProjectThread(thread)) {
    throw new Error("The system chat works in no project.");
  }
  return thread;
}

function requireLiveProjectThread(id: string): ProjectThread {
  requireLiveThread(id);
  return requireProjectThread(id);
}

function validatedAgent(agentType: AgentType): void {
  if (!AGENT_TYPES.includes(agentType)) {
    throw new Error(`agentType must be one of: ${AGENT_TYPES.join(", ")}`);
  }
}

function requireOpenCoordinatorSlot(projectId: string): void {
  if (threadStmts.hasActiveCoordinator(projectId)) {
    throw new Error("This project already has an active coordinator.");
  }
}

function requireWorktreeThread(id: string): ProjectThread & { branch: string; baseBranch: string } {
  const thread = requireLiveProjectThread(id);
  if (thread.mode !== "worktree" || !thread.branch || !thread.baseBranch) {
    throw new Error("This thread has no worktree branch.");
  }
  return thread as ProjectThread & { branch: string; baseBranch: string };
}

/** First sentence or line of the prompt, whichever is shorter, clipped. */
export function titleFromPrompt(prompt: string): string {
  const trimmed = prompt.trim();
  if (!trimmed) {
    return "New thread";
  }
  const firstSentence = trimmed.split(/(?<=[.!?])\s+/)[0] ?? trimmed;
  const firstLine = trimmed.split(/\r?\n/)[0] ?? trimmed;
  const candidate = firstSentence.length <= firstLine.length ? firstSentence : firstLine;
  return candidate.length > TITLE_LIMIT
    ? `${candidate.slice(0, TITLE_LIMIT - 1).trimEnd()}…`
    : candidate;
}

/** Thread lifecycle: everything that changes what a thread is, as opposed to what it says. */
export class ThreadService {
  private readonly answeringDecisions = new Set<string>();

  /** `systemDir` is where the system chat's agent runs: it has no checkout of its own. */
  constructor(
    private broadcast: BroadcastFn,
    private systemDir: string,
  ) {}

  async startSystemChat(input: StartSystemChatInput): Promise<Thread> {
    validatedAgent(input?.agentType);
    const prompt = input.prompt?.trim() ?? "";
    const attachments = await validateAttachments(input.attachments);
    if (!prompt && attachments.length === 0) {
      throw new Error("message or attachment is required");
    }
    const config = validatedConfig(input.config);
    const command = buildCommand(input.agentType, input.customCommand);
    if (threadStmts.system()) {
      throw new Error("The system chat is already running.");
    }
    mkdirSync(this.systemDir, { recursive: true });

    const now = Date.now();
    const thread: Thread = {
      agentType: input.agentType,
      archivedAt: null,
      assignment: null,
      baseBranch: null,
      branch: null,
      command,
      createdAt: now,
      cwd: this.systemDir,
      id: randomUUID(),
      initiative: null,
      mode: "local",
      planMode: false,
      projectId: null,
      sessionId: null,
      status: "idle",
      title: titleFromPrompt(prompt),
      unread: false,
      updatedAt: now,
    };
    threadStmts.insert(thread);
    this.broadcast({ thread, type: "system-updated" });
    this.sendInBackground(thread, prompt, { kind: "user" }, { attachments, config });
    return thread;
  }

  async create(
    input: CreateThreadInput,
    collaboration?: Delegation | AssignmentVerification,
    origin: PromptOrigin = { kind: "user" },
  ): Promise<ProjectThread> {
    const verification = collaboration && "workerId" in collaboration ? collaboration : undefined;
    const delegation = collaboration && "brief" in collaboration ? collaboration : undefined;
    const project = requireProject(input?.projectId);
    validatedAgent(input.agentType);
    if (!MODES.includes(input.mode)) {
      throw new Error(`mode must be one of: ${MODES.join(", ")}`);
    }
    const planMode = input.planMode === true;
    const coordinator = input.coordinator === true;
    if (planMode && input.agentType !== "claude-code") {
      throw new Error("plan mode needs Claude Code");
    }
    const mode = input.mode;
    const prompt = input.prompt?.trim() ?? "";
    if (coordinator && (!prompt || planMode || collaboration)) {
      throw new Error("A coordinator needs a goal and must use a standard agent session.");
    }
    if (coordinator) requireOpenCoordinatorSlot(project.id);
    if (delegation) {
      this.requireAssignment(delegation, project.id, mode);
    }
    const attachments = await validateAttachments(input.attachments);
    const config = validatedConfig(input.config);
    const command = buildCommand(input.agentType, input.customCommand);

    const worker = verification
      ? this.requireInitiativeWorker(verification.coordinatorId, verification.workerId)
      : undefined;
    const id = randomUUID();
    let cwd = worker?.cwd ?? project.localPath;
    let branch: string | null = null;
    let baseBranch: string | null = null;
    if (mode === "worktree") {
      const git = new GitWorktreeManager(project.localPath);
      const { base, commit } = await git.resolveWorktreeBase(
        input.baseBranch?.trim() || project.baseBranch,
      );
      baseBranch = base;
      ({ worktreePath: cwd, branch } = await git.createWorktree(id, commit));
    }

    const now = Date.now();
    const thread: ProjectThread = {
      agentType: input.agentType,
      archivedAt: null,
      assignment: delegation ? { ...delegation, report: null } : null,
      baseBranch,
      branch,
      command,
      createdAt: now,
      cwd,
      id,
      initiative: coordinator ? { decision: null, goal: prompt } : null,
      mode,
      planMode,
      projectId: project.id,
      sessionId: null,
      status: "idle",
      title: input.title?.trim() || titleFromPrompt(prompt),
      unread: false,
      updatedAt: now,
      ...(verification && { verification }),
    };
    try {
      if (coordinator) requireOpenCoordinatorSlot(project.id);
      if (delegation) {
        this.requireAssignment(delegation, project.id, mode);
        recordInitiativeActivity(
          {
            ...activityThread(thread),
            author: requireThread(delegation.coordinatorId).title,
            body: delegation.brief,
            coordinatorId: delegation.coordinatorId,
            kind: "assignment",
          },
          () => threadStmts.insert(thread),
        );
      } else if (verification && worker) {
        recordInitiativeActivity(
          {
            ...activityThread(thread, worker.assignment?.taskId),
            author: requireThread(verification.coordinatorId).title,
            body: `${worker.title} · ${verification.commit.slice(0, 12)}\n${prompt}`,
            coordinatorId: verification.coordinatorId,
            kind: "verification-started",
          },
          () => threadStmts.insert(thread),
        );
      } else {
        threadStmts.insert(thread);
      }
    } catch (error) {
      if (mode === "worktree") {
        await new GitWorktreeManager(project.localPath)
          .removeWorktree(cwd)
          .catch((cleanupError) => {
            log.warn("could not remove unused worktree", { id, ...errorMeta(cleanupError) });
          });
      }
      throw error;
    }
    gitWatcher.watchThread(thread);
    this.syncThreads();

    if (prompt || attachments.length > 0) {
      this.sendInBackground(thread, prompt, origin, { attachments, config });
    } else if (config) {
      threadSessions.setInitialConfig(thread.id, config);
    }
    return thread;
  }

  private requireAssignment(assignment: Delegation, projectId: string, mode: ThreadMode): void {
    const coordinator = requireLiveThread(assignment.coordinatorId);
    const task = taskStmts.get(assignment.taskId);
    if (!coordinator.initiative || coordinator.projectId !== projectId || mode !== "worktree") {
      throw new Error("Initiative workers need a worktree in the coordinator’s project.");
    }
    if (task?.threadId !== coordinator.id || !assignment.brief) {
      throw new Error("Choose a milestone from the coordinator’s tasks and provide a brief.");
    }
  }

  setInitiativeDecision(
    id: string,
    request: { question: string; options: Omit<DecisionOption, "id">[] } | null,
  ): Thread {
    const coordinator = this.requireCoordinator(id);
    const decision = request && {
      id: randomUUID(),
      question: request.question,
      options: request.options.map((option, index) => ({ ...option, id: String(index + 1) })),
    };
    const question = decision ?? coordinator.initiative.decision;
    if (!question) return coordinator;
    recordInitiativeActivity(
      {
        ...activityThread(coordinator),
        author: coordinator.title,
        body: decision
          ? [
              decision.question,
              ...decision.options.map(({ label, description }) =>
                description ? `• ${label} — ${description}` : `• ${label}`,
              ),
            ].join("\n")
          : question.question,
        coordinatorId: id,
        kind: decision ? "decision-requested" : "decision-withdrawn",
      },
      () => threadStmts.setInitiativeDecision(id, decision),
    );
    return this.emitThread(id);
  }

  async answerDecision(id: string, decisionId: string, input: DecisionAnswer): Promise<void> {
    const coordinator = this.requireCoordinator(id);
    const { decision } = coordinator.initiative;
    if (!decision || decision.id !== decisionId) {
      throw new Error("This decision is no longer open.");
    }
    if (
      this.answeringDecisions.has(decisionId) ||
      threadSessions.isDecisionQueued(id, decisionId)
    ) {
      throw new Error("An answer is already queued for this decision.");
    }
    const answer = decisionAnswerSchema.parse(input);
    const option =
      "optionId" in answer
        ? decision.options.find(({ id }) => id === answer.optionId)
        : { label: answer.text };
    if (!option) {
      throw new Error("This answer is no longer available.");
    }
    const decisionResponse: DecisionResponseMetadata = {
      decisionId,
      question: decision.question,
      ...("optionId" in answer
        ? { kind: "option", optionId: answer.optionId }
        : { kind: "custom" }),
    };
    this.answeringDecisions.add(decisionId);
    try {
      await threadSessions.send(coordinator, option.label, undefined, {
        decisionResponse,
        delivery: "queue",
        origin: { kind: "user" },
      });
    } finally {
      this.answeringDecisions.delete(decisionId);
    }
  }

  startInitiative(id: string, goal: string, title?: string): Thread {
    const thread = requireLiveProjectThread(id);
    if (thread.planMode || thread.assignment || thread.verification || thread.initiative) {
      throw new Error(
        "Start an initiative from a standard thread with no existing initiative or assignment.",
      );
    }
    requireOpenCoordinatorSlot(thread.projectId);
    threadStmts.startInitiative(id, goal, title || titleFromPrompt(goal));
    return this.emitThread(id);
  }

  setInitiativeGoal(id: string, goal: string): Thread {
    this.requireCoordinator(id);
    threadStmts.setInitiativeGoal(id, goal);
    return this.emitThread(id);
  }

  requireCoordinator(id: string) {
    const thread = requireLiveProjectThread(id);
    if (!thread.initiative) {
      throw new Error("Ask the initiative coordinator, or start an initiative in this chat first.");
    }
    return { ...thread, initiative: thread.initiative };
  }

  requireInitiativeWorker(coordinatorId: string, workerId: string) {
    this.requireCoordinator(coordinatorId);
    const worker = requireWorktreeThread(workerId);
    if (worker.assignment?.coordinatorId !== coordinatorId) {
      throw new Error("This worker does not belong to your initiative.");
    }
    return worker;
  }

  async spawnVerifier(
    coordinatorId: string,
    workerId: string,
    brief: string,
    agentType?: AgentType,
  ): Promise<Thread> {
    const coordinator = this.requireCoordinator(coordinatorId);
    const worker = this.requireInitiativeWorker(coordinatorId, workerId);
    const git = new GitWorktreeManager(worker.cwd);
    const [{ commit }, { commit: baseCommit }] = await Promise.all([
      git.resolveWorktreeBase("HEAD"),
      git.resolveWorktreeBase(worker.baseBranch),
    ]);
    const type = agentType ?? coordinator.agentType;
    return this.create(
      {
        agentType: type,
        customCommand: type === "custom" ? coordinator.command : undefined,
        mode: "local",
        planMode: false,
        projectId: coordinator.projectId,
        prompt: brief,
        title: titleFromPrompt(`Verify ${worker.title}`),
      },
      { baseCommit, commit, coordinatorId, report: null, workerId },
      {
        kind: "agent",
        action: "delegation",
        sender: { id: coordinator.id, title: coordinator.title },
      },
    );
  }

  async reportVerification(id: string, report: VerificationReport): Promise<Thread> {
    const verifier = requireLiveThread(id);
    const { verification } = verifier;
    if (!verification) throw new Error("Only a verifier can publish an independent result.");
    this.requireCoordinator(verification.coordinatorId);
    if (report.outcome !== "blocked") {
      const git = new GitWorktreeManager(verifier.cwd);
      const [{ commit }, dirty] = await Promise.all([
        git.resolveWorktreeBase("HEAD"),
        git.hasUncommittedChanges(verifier.cwd),
      ]);
      if (commit !== verification.commit || dirty) {
        throw new Error(
          "The checkout changed during verification. Report blocked, then verify the current commit in a new run.",
        );
      }
    }

    const current = requireLiveThread(id);
    this.requireCoordinator(verification.coordinatorId);
    const previous = current.verification?.report;
    if (previous?.outcome === report.outcome && previous.summary === report.summary) return current;
    const worker = threadStmts.get(verification.workerId);
    const recipient =
      report.outcome === "failed" && worker?.archivedAt === null ? worker : undefined;
    recordInitiativeActivity(
      {
        ...activityThread(current, worker?.assignment?.taskId),
        author: current.title,
        body: `${worker?.title ?? "Assignment"} · ${verification.commit.slice(0, 12)}\n${report.summary}`,
        coordinatorId: verification.coordinatorId,
        kind: `verification-${report.outcome}`,
        ...(recipient && { recipient: handoffFor(recipient) }),
      },
      () => threadStmts.setVerification(id, { ...verification, report }),
    );
    return this.emitThread(id);
  }

  reportAssignment(callerId: string, workerId: string, report: AssignmentReport | null): Thread {
    const caller = requireLiveThread(callerId);
    const worker = requireLiveThread(workerId);
    if (
      !worker.assignment ||
      (caller.id !== worker.id && caller.id !== worker.assignment.coordinatorId)
    ) {
      throw new Error("Only the assigned worker or its coordinator can report on an assignment.");
    }
    const previous = worker.assignment.report;
    if (previous?.status === report?.status && previous?.summary === report?.summary) return worker;
    recordInitiativeActivity(
      {
        ...activityThread(worker),
        author: caller.title,
        body: report?.summary ?? previous?.summary ?? "",
        coordinatorId: worker.assignment.coordinatorId,
        kind: report?.status ?? "report-cleared",
      },
      () => threadStmts.setAssignmentReport(worker.id, report),
    );
    return this.emitThread(worker.id);
  }

  config(id: string) {
    return threadSessions.config(requireLiveThread(id));
  }

  async send(id: string, text: string, clientId?: string, options?: PromptOptions): Promise<void> {
    const attachments = await validateAttachments(options?.attachments);
    if (!text?.trim() && attachments.length === 0) {
      throw new Error("message or attachment is required");
    }
    const thread = requireLiveThread(id);
    await threadSessions.send(thread, text, clientId, {
      attachments,
      config: validatedConfig(options?.config),
      delivery: options?.delivery === "steer" ? "steer" : "queue",
      origin: { kind: "user" },
    });
  }

  sendCrossThreadMessage(
    id: string,
    sender: Pick<Thread, "id" | "title">,
    text: string,
    action: "message" | "delegation" = "message",
  ) {
    const thread = requireLiveThread(id);
    return threadSessions.send(thread, text.trim(), undefined, {
      delivery: action === "message" ? "steer-only" : "queue",
      origin: { kind: "agent", action, sender: { id: sender.id, title: sender.title } },
    });
  }

  async sendAppMessage(id: string, text: string): Promise<void> {
    await threadSessions.send(requireLiveThread(id), text, undefined, { origin: { kind: "app" } });
  }

  /** Tell the agent the user did what it asked. An archived thread has no one to tell. */
  userTaskDone(task: Task): void {
    const thread = requireThread(task.threadId);
    if (thread.archivedAt === null) {
      this.sendInBackground(thread, userTaskDonePrompt(task), { kind: "app" });
    }
  }

  /** Put the thread's agent on a task: what dragging it into progress means. */
  startTask(task: Task): void {
    const thread = requireLiveThread(task.threadId);
    this.sendInBackground(thread, workOnTaskPrompt(task), { kind: "app" });
  }

  async archive(id: string): Promise<Thread> {
    const thread = requireProjectThread(id);
    gitWatcher.unwatchThread(thread.id);
    await threadSessions.stop(thread.id);
    if (threadStmts.archive(thread.id, Date.now()).changes === 0) {
      throw new Error("thread is already archived");
    }
    this.syncThreads();
    return requireThread(thread.id);
  }

  async unarchive(id: string): Promise<Thread> {
    const thread = requireProjectThread(id);
    if (thread.archivedAt === null) {
      throw new Error("thread is not archived");
    }
    if (thread.initiative) requireOpenCoordinatorSlot(thread.projectId);
    if (thread.mode === "worktree") {
      // Reuses the existing worktree, or re-attaches the branch if it was removed.
      await new GitWorktreeManager(requireProject(thread.projectId).localPath).createWorktree(
        thread.id,
        thread.baseBranch ?? "HEAD",
      );
    }
    if (thread.initiative) requireOpenCoordinatorSlot(thread.projectId);
    if (threadStmts.unarchive(id).changes === 0) {
      throw new Error("thread is not archived");
    }
    const restored = requireThread(id);
    gitWatcher.watchThread(restored);
    this.syncThreads();
    return restored;
  }

  async delete(id: string): Promise<void> {
    const thread = requireThread(id);
    gitWatcher.unwatchThread(id);
    await threadSessions.discard(id);
    if (thread.mode === "worktree" && isProjectThread(thread)) {
      await new GitWorktreeManager(requireProject(thread.projectId).localPath).removeWorktree(
        thread.cwd,
      );
    }
    threadStmts.delete(id);
    if (isProjectThread(thread)) {
      this.syncThreads();
    } else {
      this.broadcast({ thread: null, type: "system-updated" });
    }
  }

  rename(id: string, title: string): Thread {
    requireThread(id);
    const next = title?.trim();
    if (!next) {
      throw new Error("title is required");
    }
    threadStmts.setTitle(id, next);
    return this.emitThread(id);
  }

  markRead(id: string): void {
    const thread = requireThread(id);
    if (thread.unread) {
      threadStmts.setUnread(id, false);
      this.emitThread(id);
    }
  }

  async restart(id: string): Promise<void> {
    const thread = requireLiveThread(id);
    await threadSessions.restart(thread);
  }

  async exitPlanMode(id: string): Promise<Thread> {
    const thread = requireLiveThread(id);
    if (!thread.planMode) {
      throw new Error("thread is not in plan mode");
    }
    threadStmts.setPlanMode(id, false);
    await threadSessions.exitPlanMode(id);
    return this.emitThread(id);
  }

  /**
   * Give a local thread its own worktree. Uncommitted work in the project root is copied in
   * (never removed from the root — it may not all be the agent's), and the conversation
   * continues in a forked session rooted at the new cwd.
   */
  async moveToWorktree(id: string, options?: MoveToWorktreeOptions): Promise<Thread> {
    const thread = requireLiveProjectThread(id);
    if (thread.verification) {
      throw new Error("This verifier uses its assigned checkout.");
    }
    if (thread.mode !== "local") {
      throw new Error("thread already has a worktree");
    }
    if (threadSessions.isBusy(id)) {
      throw new Error("wait for the agent's turn to finish, or stop it, before moving");
    }

    const project = requireProject(thread.projectId);
    const git = new GitWorktreeManager(project.localPath);
    const { base, commit } = await git.resolveWorktreeBase(options?.startPoint?.trim() || "HEAD");
    const snapshot = options?.carryChanges === false ? null : await git.snapshotChanges();
    const { worktreePath, branch } = await git.createWorktree(id, commit);
    try {
      if (snapshot) await git.applySnapshot(worktreePath, snapshot);
    } catch (error) {
      log.warn("could not carry uncommitted changes", { id, ...errorMeta(error) });
      this.broadcast({
        notification: {
          message: `Moved to a worktree, but uncommitted changes could not be carried over: ${(error as Error).message}`,
          threadId: id,
          type: "error",
        },
        type: "notification",
      });
    }

    gitWatcher.unwatchThread(id);
    threadStmts.setWorktree(id, worktreePath, branch, base);
    const moved = requireThread(id);
    gitWatcher.watchThread(moved);
    this.syncThreads();
    if (thread.sessionId) {
      try {
        await threadSessions.restart(moved, { forkFrom: thread.sessionId });
      } catch (error) {
        this.broadcast({
          notification: {
            message: `Moved to a worktree, but the agent could not restart: ${(error as Error).message}`,
            threadId: id,
            type: "error",
          },
          type: "notification",
        });
      }
    }
    return requireThread(id);
  }

  async setBaseBranch(id: string, baseBranch: string): Promise<Thread> {
    const thread = requireWorktreeThread(id);
    const next = baseBranch?.trim();
    if (!next) {
      throw new Error("baseBranch is required");
    }
    const branches = await new GitWorktreeManager(
      requireProject(thread.projectId).localPath,
    ).listBranches();
    if (next === thread.branch || !branches.some((b) => b.name === next)) {
      throw new Error("Choose a different local base branch.");
    }
    threadStmts.setBaseBranch(id, next);
    const updated = this.emitThread(id);
    gitWatcher.watchThread(updated);
    return updated;
  }

  async rebase(id: string) {
    const thread = requireWorktreeThread(id);
    const live = threadSessions.isLive(id);
    const git = new GitWorktreeManager(requireProject(thread.projectId).localPath);
    const result = await git.rebase(thread.cwd, thread.baseBranch, !live);
    if (result.conflicted && live) {
      await this.sendAppMessage(
        id,
        "There are conflicts rebasing onto the base branch. Resolve them, complete the rebase, and commit.",
      );
    }
    return { ...result, resolving: result.conflicted && live };
  }

  private sendInBackground(
    thread: Thread,
    text: string,
    origin: PromptOrigin,
    options?: PromptOptions,
  ): void {
    // Starting an agent takes seconds; failures surface through the thread's own state.
    threadSessions.send(thread, text, undefined, { ...options, origin }).catch((error: Error) => {
      log.warn("could not send to thread", { threadId: thread.id, ...errorMeta(error) });
    });
  }

  private emitThread(id: string): Thread {
    const thread = requireThread(id);
    this.broadcast({ thread, type: "thread-updated" });
    return thread;
  }

  private syncThreads(): void {
    this.broadcast({
      archivedThreads: threadStmts.listArchived(),
      threads: threadStmts.list(),
      type: "threads-sync",
    });
  }
}
