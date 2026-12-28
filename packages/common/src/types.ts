export const AGENT_TYPES = ["claude-code", "codex", "antigravity", "custom"] as const;
export type AgentType = (typeof AGENT_TYPES)[number];

/**
 * The ACP session config categories the composer offers: the model, its reasoning level,
 * model switches such as fast mode, and the permission mode.
 */
export type AgentConfigCategory = "model" | "thought_level" | "model_config" | "mode";

/** One of an agent's session settings, as ACP `session/set_config_option` takes it. */
export interface AgentConfigOption {
  id: string;
  name: string;
  description?: string;
  category: AgentConfigCategory;
  current: string;
  choices: { id: string; name: string; description?: string }[];
}

/** Config option id → the value to set before the next turn. */
export type AgentConfigChoice = Record<string, string>;

export interface PromptAttachment {
  name: string;
  path: string;
}

export interface PromptOptions {
  attachments?: PromptAttachment[];
  config?: AgentConfigChoice;
  /**
   * What happens when a turn is running: `steer` injects the prompt into it where the agent
   * supports that, `queue` (the default) sends it after the turn ends.
   */
  delivery?: "steer" | "queue";
}

// ─── ACP conversation state ──────────────────────────────────────────────────

export type AcpTurnStatus = "idle" | "running" | "completed" | "failed";

export interface AcpMessage {
  id: string;
  /** Set on the final reply when the provider finishes its turn. */
  completedAt?: number;
  durationMs?: number;
  text: string;
  seq?: number;
}

export type PromptOrigin =
  | { kind: "user" }
  | { kind: "app" }
  | {
      kind: "agent";
      action: "message" | "delegation";
      sender: Pick<Thread, "id" | "title">;
      lifetime?: SubagentLifetime;
    }
  | {
      kind: "agent";
      action: "result";
      sender: Pick<Thread, "id" | "title">;
      outcome: DelegationOutcome;
      artifacts: ArtifactReference[];
    };

export interface AcpUserMessage {
  id: string;
  userText: string;
  /** History recorded before origin was stored is displayed as user input. */
  origin?: PromptOrigin;
  /** Timeline position, shared with messages and tool calls. */
  seq: number;
  clientId?: string;
  attachments?: string[];
  decisionResponse?: DecisionResponseMetadata;
}

export interface AcpToolCall {
  id: string;
  title: string;
  kind: string;
  status: string;
  location?: string | null;
  inputSummary?: string | null;
  /** The full input, pretty-printed and clipped, for the expanded row. */
  inputDetail?: string | null;
  resultSummary?: string | null;
  /** The file changes an edit tool reported, clipped. */
  diffs?: ToolCallDiff[];
  seq?: number;
}

export interface ToolCallDiff {
  path: string;
  /** Null when the tool created the file. */
  oldText: string | null;
  newText: string;
}

/** A thread's conversation, as the chat renders it. */
export interface ThreadChatState {
  threadId: string;
  sessionId: string | null;
  status: AcpTurnStatus;
  userMessages: AcpUserMessage[];
  messages: AcpMessage[];
  toolCalls: AcpToolCall[];
  /** Prompts waiting for the running turn to end, oldest first. */
  queued: { text: string; origin: PromptOrigin }[];
  queuedDecisionIds?: string[];
  /** The live agent takes messages into a running turn (ACP `_session/steering`). */
  steerable?: boolean;
  /** The last successful provider handshake registered the AgentForge MCP tools. */
  agentforgeTools?: boolean;
  /** The plan a plan-mode thread offered via ExitPlanMode, as markdown. */
  plan: string | null;
  lastError: string | null;
  updatedAt: number;
  config?: AgentConfigOption[] | null;
  /** What the user chose last; reapplied before each turn and after a restart. */
  preferredConfig?: AgentConfigChoice;
}

/**
 * A git repository AgentForge manages threads for.
 *
 * `repoUrl` is origin's URL, or "" for a local-only repo. `baseBranch` is what new worktree
 * threads branch from unless the thread overrides it.
 */
export interface Project {
  id: string;
  name: string;
  localPath: string;
  repoUrl: string;
  baseBranch: string;
  createdAt: number;
}

export interface DocRevision {
  revision: number;
  title: string;
  author: string;
  authorThreadId: string | null;
  updatedAt: number;
}

export interface ProjectDocSummary extends DocRevision {
  contributorThreadIds?: string[];
  id: string;
  projectId: string;
}

export interface ProjectDoc extends ProjectDocSummary {
  markdown: string;
}

export interface DocContent {
  title: string;
  markdown: string;
}

/**
 * `local` threads work in the project root; `worktree` threads get their own git worktree
 * on branch `agent/<threadId>`.
 */
export type ThreadMode = "local" | "worktree";

/** A link to the exact revision an agent shared with its parent. */
export interface ArtifactReference {
  id: string;
  title: string;
  revision: number;
  projectId: string;
  kind: "document" | "file";
}

export interface FileArtifact extends ArtifactReference {
  kind: "file";
  threadId: string;
  author: string;
  /** Checkout-relative, with / separators on every platform. */
  path: string;
  mimeType: string;
  size: number;
  updatedAt: number;
}

export interface FileArtifactContent extends FileArtifact {
  bytes: Uint8Array;
}

export type SubagentLifetime = "persistent" | "disposable";
export type DelegationOutcome = "completed" | "failed" | "cancelled" | "interrupted";

export interface DelegationRecord {
  threadId: string;
  parentId: string;
  kind: "worker" | "scout" | "verifier";
  lifetime: SubagentLifetime;
  status: "created" | "running" | DelegationOutcome;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  result: string | null;
}

export interface Subagent extends DelegationRecord {
  title: string;
  agentType: AgentType;
  projectId: string;
  archivedAt: number | null;
}

/** Process state is independent of the initial assignment's outcome. */
export type ThreadStatus = "idle" | "running" | "error";

export interface Initiative {
  goal: string;
  decision: InitiativeDecision | null;
}

export interface HandoffRecipient {
  threadId: string;
  title: string;
  acknowledgedAt: number | null;
}

export interface InitiativeActivity {
  id: number;
  coordinatorId: string;
  createdAt: number;
  kind:
    | "assignment"
    | "blocked"
    | "ready"
    | "report-cleared"
    | "research-started"
    | "research-finding"
    | "decision-requested"
    | "decision-answered"
    | "decision-withdrawn"
    | "review-result"
    | "verification-started"
    | "verification-passed"
    | "verification-failed"
    | "verification-blocked"
    | "update";
  author: string;
  body: string;
  threadId?: string;
  threadTitle?: string;
  taskId?: string;
  taskTitle?: string;
  docId?: string;
  docTitle?: string;
  recipient?: HandoffRecipient;
}

export interface InitiativeActivityPage {
  entries: InitiativeActivity[];
  nextBefore?: number;
}

export interface InitiativeDecision {
  id: string;
  question: string;
  options: DecisionOption[];
}

export interface DecisionOption {
  id: string;
  label: string;
  description?: string;
}

export type DecisionAnswer = { optionId: string } | { text: string };

export type DecisionResponseMetadata = {
  decisionId: string;
  question: string;
} & ({ kind: "option"; optionId: string } | { kind: "custom" });

export interface AssignmentReport {
  status: "blocked" | "ready";
  summary: string;
}

export interface Assignment {
  coordinatorId: string;
  taskId: string | null;
  brief: string;
  report: AssignmentReport | null;
}

export interface VerificationReport {
  outcome: "passed" | "failed" | "blocked";
  summary: string;
}

export interface AssignmentVerification {
  coordinatorId: string;
  workerId: string;
  commit: string;
  baseCommit: string;
  report: VerificationReport | null;
}

/** A conversation with one agent. The unit of work in AgentForge. */
export interface Thread {
  parentThreadId?: string;
  lifetime?: SubagentLifetime;
  id: string;
  /** null for the system chat: it works across every project, in no checkout. */
  projectId: string | null;
  title: string;
  agentType: AgentType;
  command: string;
  mode: ThreadMode;
  /** Read-only research: the agent runs in plan mode and offers a plan instead of editing. */
  planMode: boolean;
  /** A disposable agent shares its parent's checkout. A verifier shares its worker's checkout. */
  cwd: string;
  /** Worktree threads only. */
  branch: string | null;
  /** Worktree threads only: what diff and rebase compare against. */
  baseBranch: string | null;
  status: ThreadStatus;
  /** A turn ended since the user last looked at this thread. */
  unread: boolean;
  pinned?: boolean;
  /** The user is done with it for now. New activity clears this. */
  settledAt?: number;
  /** Out of the way until this time, or until new activity. */
  snoozedUntil?: number;
  initiative: Initiative | null;
  assignment: Assignment | null;
  verification?: AssignmentVerification;
  sessionId: string | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** Every thread but the system chat. */
export type ProjectThread = Thread & { projectId: string };

export function isProjectThread(thread: Thread): thread is ProjectThread {
  return thread.projectId !== null;
}

export type TaskStatus = "todo" | "in_progress" | "done";

/**
 * Where a task came from. `agent` tasks are written through the AgentForge MCP tools,
 * `plan` tasks mirror the agent's native ACP plan (or a plan-mode plan), `issue` tasks are
 * imported from GitHub or Linear.
 */
export type TaskSource = "user" | "agent" | "plan" | "issue";

/**
 * Who does a task. `user` tasks are to-dos an agent hands the human (an approval, a credential,
 * a manual check); they are listed on Home, and finishing one tells the agent.
 */
export type TaskAssignee = "agent" | "user";

/** A checklist item inside a thread. */
export interface Task {
  id: string;
  threadId: string;
  projectId: string;
  title: string;
  notes: string;
  dependsOn?: string[];
  status: TaskStatus;
  source: TaskSource;
  assignee: TaskAssignee;
  /** `github:owner/repo#12`, `linear:ENG-12`, or for plan units `unit:3`. */
  externalRef: string | null;
  externalUrl: string | null;
  position: number;
  createdAt: number;
  updatedAt: number;
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
}

export interface DiffLine {
  type: "add" | "remove" | "context";
  content: string;
  lineNo?: number; // new-file line number for add/context lines
}

export interface DiffComment {
  id: string;
  threadId: string;
  filePath: string;
  side: "additions" | "deletions";
  startLine: number;
  endLine: number;
  content: string;
  createdAt: number;
}

export interface DiffChunk {
  header: string;
  lines: DiffLine[];
}

export interface DiffFile {
  path: string;
  additions: number;
  deletions: number;
  chunks: DiffChunk[];
}

export interface DiffResult {
  files: DiffFile[];
  totalAdditions: number;
  totalDeletions: number;
  raw: string;
  generatedRaw?: string;
  isDiverged?: boolean;
  aheadCount?: number;
}

export interface GitHubIssue {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  url: string;
  labels: string[];
  assignees: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LinearTeam {
  id: string;
  name: string;
  key: string;
}

export interface LinearIssue {
  id: string;
  identifier: string;
  title: string;
  description: string;
  state: string;
  url: string;
  priority: number;
  labels: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Effective integration settings for one scope.
 *
 * Read at project scope, each key resolves project → global (→ auto-detected from the
 * project's origin, for GitHub owner/repo). `overrides` names the keys this project sets
 * itself, so the UI can tell an inherited value from a local one. Read at global scope it
 * is always empty. The PAT is account-wide and never project-scoped.
 */
export interface IntegrationConfig {
  hasPat: boolean;
  owner?: string;
  repo?: string;
  teamId?: string;
  overrides: string[];
}

export interface CodexStatus {
  installed: boolean;
  authenticated: boolean;
  ready: boolean;
  command: string | null;
  binaryPath: string | null;
  version: string | null;
  authMethod: "apikey" | "chatgpt" | "agentIdentity" | "unknown" | null;
  loginStatusText: string | null;
  error: string | null;
}

export type NotificationType = "agent-done" | "rebase-conflict" | "error" | "info";

/**
 * A notification as emitted by the backend. `id` and `timestamp` are assigned
 * by the renderer's store on receipt — see the frontend's `AppNotification`.
 */
export interface NotificationPayload {
  type: NotificationType;
  message: string;
  threadId?: string;
}

/** An external issue being imported as a task. */
export interface IssueImport {
  provider: "github" | "linear";
  /** `#12` for GitHub, the identifier (`ENG-12`) for Linear. */
  key: string;
  title: string;
  body: string;
  url: string;
}

/** A thread view side panel. Chat is the main pane and is never a panel. */
export type ThreadPanel = "subagents" | "artifacts" | "diff" | "shell" | "tasks" | "initiative";
