import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

import type {
  AssignmentReport,
  AssignmentVerification,
  DiffComment,
  DocRevision,
  InitiativeActivity,
  InitiativeDecision,
  Project,
  ProjectDoc,
  ProjectDocSummary,
  ProjectThread,
  Task,
  Thread,
} from "@agentforge/common/types";
import { migrations } from "./migrations/index.ts";
import { MigrationRunner, SqliteAdapter } from "./migrator.ts";

/**
 * Result of a `run()` call. Mirrors node:sqlite's `StatementResultingChanges`,
 * narrowed to `number`: that type is `number | bigint` because a statement can
 * opt into BigInt results via `setReadBigInts(true)` — we never do, so SQLite
 * counters always come back as plain numbers.
 */
export interface Changes {
  changes: number;
  lastInsertRowid: number;
}

type BindValue = SQLInputValue;

/**
 * Typed view over a node:sqlite `StatementSync`. `StatementSync` has no row
 * generics, so `q()` casts once and every call site keeps its original types.
 */
interface Stmt<Row> {
  all(namedParameters: Record<string, BindValue>): Row[];
  all(...anonymousParameters: BindValue[]): Row[];
  get(namedParameters: Record<string, BindValue>): Row | undefined;
  get(...anonymousParameters: BindValue[]): Row | undefined;
  run(namedParameters: Record<string, BindValue>): Changes;
  run(...anonymousParameters: BindValue[]): Changes;
}

let database: DatabaseSync | null = null;

/**
 * Prepared-statement cache keyed by SQL text. Preparing on every call is measurably
 * slower, so the cache lives here instead.
 */
const stmtCache = new Map<string, StatementSync>();

function conn(): DatabaseSync {
  if (!database) {
    throw new Error("Database is not open — call initDb(dataDir) first");
  }
  return database;
}

function q<Row = unknown>(sql: string): Stmt<Row> {
  let stmt = stmtCache.get(sql);
  if (!stmt) {
    stmt = conn().prepare(sql);
    stmtCache.set(sql, stmt);
  }
  return stmt as unknown as Stmt<Row>;
}

function inTransaction<T>(update: () => T): T {
  const db = conn();
  db.exec("BEGIN");
  try {
    const result = update();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Open `<dataDir>/agentforge.db`, apply pragmas and run migrations. App-scoped: one
 * database holds every project.
 *
 * Must be called before any statement below. Nothing in this module touches the
 * filesystem at import time: a packaged app launched from the Finder has cwd
 * `/`, so resolving the DB path at import would try to write under `/`.
 */
export function initDb(dataDir: string): void {
  if (database) {
    throw new Error("Database is already open — call closeDb() before re-opening");
  }

  mkdirSync(dataDir, { recursive: true });

  database = new DatabaseSync(join(dataDir, "agentforge.db"));

  database.exec("PRAGMA journal_mode = WAL;");
  database.exec("PRAGMA synchronous = NORMAL;");
  database.exec("PRAGMA busy_timeout = 10000;");

  // Off while migrating, as SQLite's table-rebuild procedure requires: dropping a parent
  // table would otherwise cascade into its children. Checked once the schema is final.
  database.exec("PRAGMA foreign_keys = OFF;");
  const runner = new MigrationRunner(new SqliteAdapter(database));
  runner.run(migrations);
  if (database.prepare("PRAGMA foreign_key_check").all().length > 0) {
    throw new Error("Database migration left dangling foreign keys");
  }
  database.exec("PRAGMA foreign_keys = ON;");
}

/** Close the database and drop every cached statement. */
export function closeDb(): void {
  stmtCache.clear();
  database?.close();
  database = null;
}

const ACTIVITY_COLS = `
  id, coordinator_id AS coordinatorId, created_at AS createdAt, kind, author, body,
  thread_id AS threadId, thread_title AS threadTitle, task_id AS taskId, task_title AS taskTitle,
  doc_id AS docId, doc_title AS docTitle, recipient_thread_id AS recipientId,
  recipient_title AS recipientTitle, acknowledged_at AS acknowledgedAt
`;

type RawActivity = Omit<InitiativeActivity, "recipient"> & {
  recipientId: string | null;
  recipientTitle: string | null;
  acknowledgedAt: number | null;
};

function mapActivity({
  threadId,
  threadTitle,
  taskId,
  taskTitle,
  docId,
  docTitle,
  recipientId,
  recipientTitle,
  acknowledgedAt,
  ...row
}: RawActivity): InitiativeActivity {
  return Object.assign(
    row,
    threadId && { threadId, threadTitle },
    taskId && { taskId, taskTitle },
    docId && { docId, docTitle },
    recipientId &&
      recipientTitle && {
        recipient: { threadId: recipientId, title: recipientTitle, acknowledgedAt },
      },
  );
}

export const initiativeActivityStmts = {
  handoff(id: number): InitiativeActivity | null {
    const row = q<RawActivity>(
      `SELECT ${ACTIVITY_COLS} FROM initiative_activity WHERE id = ? AND recipient_thread_id IS NOT NULL`,
    ).get(id);
    return row ? mapActivity(row) : null;
  },
  pending(
    coordinatorId: string,
    recipientId?: string,
    before?: number,
    limit = -1,
  ): InitiativeActivity[] {
    return q<RawActivity>(
      `SELECT ${ACTIVITY_COLS} FROM initiative_activity
       WHERE coordinator_id = $coordinatorId AND recipient_thread_id IS NOT NULL
         AND acknowledged_at IS NULL AND id < $before
         AND ($recipientId IS NULL OR recipient_thread_id = $recipientId)
       ORDER BY id DESC LIMIT $limit`,
    )
      .all({
        $coordinatorId: coordinatorId,
        $recipientId: recipientId ?? null,
        $before: before ?? Number.MAX_SAFE_INTEGER,
        $limit: limit,
      })
      .map(mapActivity);
  },
  acknowledge(id: number): Changes {
    return q(
      "UPDATE initiative_activity SET acknowledged_at = ? WHERE id = ? AND acknowledged_at IS NULL",
    ).run(Date.now(), id);
  },
  list(coordinatorId: string, limit: number, before?: number): InitiativeActivity[] {
    return q<RawActivity>(
      `SELECT ${ACTIVITY_COLS} FROM initiative_activity
       WHERE coordinator_id = $coordinatorId AND id < $before
       ORDER BY id DESC LIMIT $limit`,
    )
      .all({
        $coordinatorId: coordinatorId,
        $before: before ?? Number.MAX_SAFE_INTEGER,
        $limit: limit,
      })
      .map(mapActivity);
  },
  insert(entry: Omit<InitiativeActivity, "id">, update?: () => void): number {
    return inTransaction(() => {
      update?.();
      return q(`
        INSERT INTO initiative_activity (
          coordinator_id, created_at, kind, author, body, thread_id, thread_title,
          task_id, task_title, doc_id, doc_title, recipient_thread_id, recipient_title
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        entry.coordinatorId,
        entry.createdAt,
        entry.kind,
        entry.author,
        entry.body,
        entry.threadId ?? null,
        entry.threadTitle ?? null,
        entry.taskId ?? null,
        entry.taskTitle ?? null,
        entry.docId ?? null,
        entry.docTitle ?? null,
        entry.recipient?.threadId ?? null,
        entry.recipient?.title ?? null,
      ).lastInsertRowid;
    });
  },
};

const DOC_REVISION_COLS = `
  revision, title, author, author_thread_id AS authorThreadId, updated_at AS updatedAt
`;
const DOC_SUMMARY_COLS = `doc_id AS id, project_id AS projectId, ${DOC_REVISION_COLS}`;

export const projectDocStmts = {
  list(projectId: string): ProjectDocSummary[] {
    return q<ProjectDocSummary>(`
      SELECT ${DOC_SUMMARY_COLS} FROM project_doc_revisions AS doc
      WHERE project_id = ? AND revision = (
        SELECT MAX(revision) FROM project_doc_revisions
        WHERE project_id = doc.project_id AND doc_id = doc.doc_id
      )
      ORDER BY updated_at DESC, doc_id
    `).all(projectId);
  },
  get(projectId: string, id: string, revision?: number): ProjectDoc | undefined {
    return revision === undefined
      ? q<ProjectDoc>(`
          SELECT ${DOC_SUMMARY_COLS}, markdown FROM project_doc_revisions
          WHERE project_id = ? AND doc_id = ? ORDER BY revision DESC LIMIT 1
        `).get(projectId, id)
      : q<ProjectDoc>(`
          SELECT ${DOC_SUMMARY_COLS}, markdown FROM project_doc_revisions
          WHERE project_id = ? AND doc_id = ? AND revision = ?
        `).get(projectId, id, revision);
  },
  history(projectId: string, id: string): DocRevision[] {
    return q<DocRevision>(`
      SELECT ${DOC_REVISION_COLS} FROM project_doc_revisions
      WHERE project_id = ? AND doc_id = ? ORDER BY revision DESC
    `).all(projectId, id);
  },
  insert(doc: ProjectDoc): Changes {
    return q(`
      INSERT INTO project_doc_revisions
        (project_id, doc_id, revision, title, markdown, author, author_thread_id, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (project_id, doc_id, revision) DO NOTHING
    `).run(
      doc.projectId,
      doc.id,
      doc.revision,
      doc.title,
      doc.markdown,
      doc.author,
      doc.authorThreadId,
      doc.updatedAt,
    );
  },
};

interface RawThread extends Omit<
  Thread,
  "assignment" | "initiative" | "planMode" | "unread" | "verification"
> {
  verification: string | null;
  planMode: number;
  unread: number;
  initiativeGoal: string | null;
  initiativeDecision: string | null;
  coordinatorId: string | null;
  assignmentTaskId: string | null;
  assignmentBrief: string | null;
  assignmentStatus: AssignmentReport["status"] | null;
  assignmentSummary: string | null;
}

const THREAD_COLS = `
  id,
  project_id  AS projectId,
  title,
  agent_type  AS agentType,
  command,
  mode,
  plan_mode   AS planMode,
  cwd,
  branch,
  base_branch AS baseBranch,
  status,
  unread,
  initiative_goal AS initiativeGoal,
  initiative_decision AS initiativeDecision,
  coordinator_id AS coordinatorId,
  assignment_task_id AS assignmentTaskId,
  assignment_brief AS assignmentBrief,
  assignment_status AS assignmentStatus,
  assignment_summary AS assignmentSummary,
  verification,
  session_id  AS sessionId,
  archived_at AS archivedAt,
  created_at  AS createdAt,
  updated_at  AS updatedAt
`;

// node:sqlite rows have a null prototype; spreading hands callers ordinary objects.
function mapThread({
  initiativeGoal,
  initiativeDecision,
  coordinatorId,
  assignmentTaskId,
  assignmentBrief,
  assignmentStatus,
  assignmentSummary,
  verification,
  ...row
}: RawThread): Thread {
  return {
    ...row,
    ...(verification && { verification: JSON.parse(verification) as AssignmentVerification }),
    initiative: initiativeGoal
      ? {
          goal: initiativeGoal,
          decision:
            initiativeDecision === null
              ? null
              : (JSON.parse(initiativeDecision) as InitiativeDecision),
        }
      : null,
    assignment:
      coordinatorId && assignmentBrief
        ? {
            coordinatorId,
            taskId: assignmentTaskId,
            brief: assignmentBrief,
            report:
              assignmentStatus && assignmentSummary
                ? { status: assignmentStatus, summary: assignmentSummary }
                : null,
          }
        : null,
    planMode: row.planMode === 1,
    unread: row.unread === 1,
  };
}

export const threadStmts = {
  archive: (id: string, archivedAt: number): Changes =>
    q(
      `UPDATE threads SET archived_at = $archivedAt, updated_at = $archivedAt, unread = 0
       WHERE id = $id AND archived_at IS NULL`,
    ).run({ $archivedAt: archivedAt, $id: id }),
  delete: (id: string): void => {
    q("DELETE FROM threads WHERE id = ?").run(id);
  },
  get: (id: string): Thread | null => {
    const row = q<RawThread>(`SELECT ${THREAD_COLS} FROM threads WHERE id = ?`).get(id);
    return row ? mapThread(row) : null;
  },
  insert: (thread: Thread): void => {
    q(
      `INSERT INTO threads (id, project_id, title, agent_type, command, mode, plan_mode, cwd,
                            branch, base_branch, status, unread, session_id, archived_at,
                            created_at, updated_at, initiative_goal, initiative_decision,
                            coordinator_id, assignment_task_id, assignment_brief,
                            assignment_status, assignment_summary, verification)
       VALUES ($id, $projectId, $title, $agentType, $command, $mode, $planMode, $cwd,
               $branch, $baseBranch, $status, $unread, $sessionId, $archivedAt,
               $createdAt, $updatedAt, $initiativeGoal, $initiativeDecision,
               $coordinatorId, $assignmentTaskId, $assignmentBrief,
               $assignmentStatus, $assignmentSummary, $verification)`,
    ).run({
      $agentType: thread.agentType,
      $archivedAt: thread.archivedAt,
      $assignmentBrief: thread.assignment?.brief ?? null,
      $assignmentStatus: thread.assignment?.report?.status ?? null,
      $assignmentSummary: thread.assignment?.report?.summary ?? null,
      $assignmentTaskId: thread.assignment?.taskId ?? null,
      $baseBranch: thread.baseBranch,
      $branch: thread.branch,
      $command: thread.command,
      $coordinatorId: thread.assignment?.coordinatorId ?? null,
      $createdAt: thread.createdAt,
      $cwd: thread.cwd,
      $id: thread.id,
      $initiativeDecision: thread.initiative?.decision
        ? JSON.stringify(thread.initiative.decision)
        : null,
      $initiativeGoal: thread.initiative?.goal ?? null,
      $mode: thread.mode,
      $planMode: thread.planMode ? 1 : 0,
      $projectId: thread.projectId,
      $sessionId: thread.sessionId,
      $status: thread.status,
      $title: thread.title,
      $verification: thread.verification ? JSON.stringify(thread.verification) : null,
      $unread: thread.unread ? 1 : 0,
      $updatedAt: thread.updatedAt,
    });
  },
  listVerifiers: (coordinatorId: string): Thread[] =>
    q<RawThread>(`SELECT ${THREAD_COLS} FROM threads
      WHERE verification IS NOT NULL AND json_extract(verification, '$.coordinatorId') = ?
      ORDER BY created_at DESC`)
      .all(coordinatorId)
      .map(mapThread),
  setVerification: (id: string, verification: AssignmentVerification): void => {
    q("UPDATE threads SET verification = ? WHERE id = ?").run(JSON.stringify(verification), id);
  },
  /** Live project threads, most recently active first. The system chat is not one. */
  list: (): ProjectThread[] =>
    q<RawThread>(
      `SELECT ${THREAD_COLS} FROM threads
       WHERE archived_at IS NULL AND project_id IS NOT NULL ORDER BY updated_at DESC`,
    )
      .all()
      .map(mapThread) as ProjectThread[],
  listArchived: (): ProjectThread[] =>
    q<RawThread>(
      `SELECT ${THREAD_COLS} FROM threads
       WHERE archived_at IS NOT NULL AND project_id IS NOT NULL ORDER BY archived_at DESC`,
    )
      .all()
      .map(mapThread) as ProjectThread[],
  listByProject: (projectId: string): ProjectThread[] =>
    q<RawThread>(`SELECT ${THREAD_COLS} FROM threads WHERE project_id = ?`)
      .all(projectId)
      .map(mapThread) as ProjectThread[],
  /** The live system chat: the one thread with no project. */
  system: (): Thread | null => {
    const row = q<RawThread>(
      `SELECT ${THREAD_COLS} FROM threads WHERE project_id IS NULL AND archived_at IS NULL LIMIT 1`,
    ).get();
    return row ? mapThread(row) : null;
  },
  hasActiveCoordinator: (projectId: string): boolean =>
    q(
      "SELECT 1 FROM threads WHERE project_id = ? AND initiative_goal IS NOT NULL AND archived_at IS NULL LIMIT 1",
    ).get(projectId) !== undefined,
  listAssignments: (coordinatorId: string): Thread[] =>
    q<RawThread>(`SELECT ${THREAD_COLS} FROM threads WHERE coordinator_id = ? ORDER BY created_at`)
      .all(coordinatorId)
      .map(mapThread),
  /** Threads whose agent was mid-turn when the app last stopped. */
  listRunning: (): Thread[] =>
    q<RawThread>(
      `SELECT ${THREAD_COLS} FROM threads WHERE status = 'running' AND archived_at IS NULL`,
    )
      .all()
      .map(mapThread),
  loadChatState: (id: string): string | null =>
    q<{ chat_state: string | null }>("SELECT chat_state FROM threads WHERE id = ?").get(id)
      ?.chat_state ?? null,
  saveChatState: (id: string, state: string): void => {
    q("UPDATE threads SET chat_state = ? WHERE id = ?").run(state, id);
  },
  setBaseBranch: (id: string, baseBranch: string): void => {
    q("UPDATE threads SET base_branch = ?, updated_at = ? WHERE id = ?").run(
      baseBranch,
      Date.now(),
      id,
    );
  },
  setInitiativeDecision: (id: string, decision: InitiativeDecision | null): void => {
    q("UPDATE threads SET initiative_decision = ? WHERE id = ?").run(
      decision ? JSON.stringify(decision) : null,
      id,
    );
  },
  clearAnsweredDecision: (id: string, decisionId: string): Changes =>
    q(
      "UPDATE threads SET initiative_decision = NULL WHERE id = ? AND json_extract(initiative_decision, '$.id') = ?",
    ).run(id, decisionId),
  startInitiative: (id: string, goal: string, title: string): void => {
    q("UPDATE threads SET initiative_goal = ?, title = ?, updated_at = ? WHERE id = ?").run(
      goal,
      title,
      Date.now(),
      id,
    );
  },
  setInitiativeGoal: (id: string, goal: string): void => {
    q("UPDATE threads SET initiative_goal = ? WHERE id = ?").run(goal, id);
  },
  setAssignmentReport: (id: string, report: AssignmentReport | null): void => {
    q("UPDATE threads SET assignment_status = ?, assignment_summary = ? WHERE id = ?").run(
      report?.status ?? null,
      report?.summary ?? null,
      id,
    );
  },
  setPlanMode: (id: string, planMode: boolean): void => {
    q("UPDATE threads SET plan_mode = ?, updated_at = ? WHERE id = ?").run(
      planMode ? 1 : 0,
      Date.now(),
      id,
    );
  },
  setSessionId: (id: string, sessionId: string): void => {
    q("UPDATE threads SET session_id = ? WHERE id = ?").run(sessionId, id);
  },
  /** `updated_at` moves with status, so the most recently active thread sorts first. */
  setStatus: (id: string, status: Thread["status"]): void => {
    q("UPDATE threads SET status = ?, updated_at = ? WHERE id = ?").run(status, Date.now(), id);
  },
  setTitle: (id: string, title: string): void => {
    q("UPDATE threads SET title = ?, updated_at = ? WHERE id = ?").run(title, Date.now(), id);
  },
  setUnread: (id: string, unread: boolean): void => {
    q("UPDATE threads SET unread = ? WHERE id = ?").run(unread ? 1 : 0, id);
  },
  setWorktree: (id: string, cwd: string, branch: string, baseBranch: string): void => {
    q(
      `UPDATE threads SET mode = 'worktree', cwd = ?, branch = ?, base_branch = ?, updated_at = ?
       WHERE id = ?`,
    ).run(cwd, branch, baseBranch, Date.now(), id);
  },
  unarchive: (id: string): Changes =>
    q(
      `UPDATE threads SET archived_at = NULL, updated_at = ?
       WHERE id = ? AND archived_at IS NOT NULL`,
    ).run(Date.now(), id),
};

const TASK_COLS = `
  t.id,
  t.thread_id    AS threadId,
  th.project_id  AS projectId,
  t.title, t.notes, t.status, t.source, t.assignee,
  t.external_ref AS externalRef,
  t.external_url AS externalUrl,
  t.position,
  t.created_at   AS createdAt,
  t.updated_at   AS updatedAt,
  (SELECT json_group_array(prerequisite_id)
   FROM milestone_dependencies WHERE milestone_id = t.id) AS dependencyIds
`;

const TASK_FROM = "FROM tasks t JOIN threads th ON th.id = t.thread_id";

type RawTask = Omit<Task, "dependsOn"> & { dependencyIds: string };

function mapTask({ dependencyIds, ...task }: RawTask): Task {
  const dependsOn = JSON.parse(dependencyIds) as string[];
  return dependsOn.length ? { ...task, dependsOn } : task;
}

export const taskStmts = {
  delete: (id: string): void => {
    q("DELETE FROM tasks WHERE id = ?").run(id);
  },
  get: (id: string): Task | null => {
    const row = q<RawTask>(`SELECT ${TASK_COLS} ${TASK_FROM} WHERE t.id = ?`).get(id);
    return row ? mapTask(row) : null;
  },
  insert: (task: Omit<Task, "projectId">): void => {
    q(
      `INSERT INTO tasks (id, thread_id, title, notes, status, source, assignee, external_ref,
                          external_url, position, created_at, updated_at)
       VALUES ($id, $threadId, $title, $notes, $status, $source, $assignee, $externalRef,
               $externalUrl, $position, $createdAt, $updatedAt)`,
    ).run({
      $assignee: task.assignee,
      $createdAt: task.createdAt,
      $externalRef: task.externalRef,
      $externalUrl: task.externalUrl,
      $id: task.id,
      $notes: task.notes,
      $position: task.position,
      $source: task.source,
      $status: task.status,
      $threadId: task.threadId,
      $title: task.title,
      $updatedAt: task.updatedAt,
    });
  },
  /** Every task of every live thread. */
  list: (): Task[] =>
    q<RawTask>(
      `SELECT ${TASK_COLS} ${TASK_FROM} WHERE th.archived_at IS NULL
       ORDER BY t.thread_id, t.position`,
    )
      .all()
      .map(mapTask),
  listByThread: (threadId: string): Task[] =>
    q<RawTask>(`SELECT ${TASK_COLS} ${TASK_FROM} WHERE t.thread_id = ? ORDER BY t.position`)
      .all(threadId)
      .map(mapTask),
  setDependencies: (id: string, dependsOn: string[]): void => {
    inTransaction(() => {
      q("DELETE FROM milestone_dependencies WHERE milestone_id = ?").run(id);
      for (const prerequisite of dependsOn) {
        q("INSERT INTO milestone_dependencies (milestone_id, prerequisite_id) VALUES (?, ?)").run(
          id,
          prerequisite,
        );
      }
    });
  },
  /** Next position at the end of a thread's list. */
  nextPosition: (threadId: string): number =>
    (q<{ p: number | null }>("SELECT MAX(position) AS p FROM tasks WHERE thread_id = ?").get(
      threadId,
    )?.p ?? -1) + 1,
  update: (
    id: string,
    data: { title: string; notes: string; status: Task["status"]; position: number },
  ): void => {
    q(
      `UPDATE tasks SET title = $title, notes = $notes, status = $status, position = $position,
                        updated_at = $updatedAt
       WHERE id = $id`,
    ).run({
      $id: id,
      $notes: data.notes,
      $position: data.position,
      $status: data.status,
      $title: data.title,
      $updatedAt: Date.now(),
    });
  },
};

/**
 * Integration settings, keyed by scope: `GLOBAL_SCOPE` or a project id. Reads are per
 * scope; resolving project → global is the caller's job, so it can also report which
 * keys a project overrides.
 */
export const GLOBAL_SCOPE = "";

export const integrationStmts = {
  deleteAll: (scope: string, provider: string): void => {
    q("DELETE FROM integration_configs WHERE scope = ? AND provider = ?").run(scope, provider);
  },
  deleteScope: (scope: string): void => {
    q("DELETE FROM integration_configs WHERE scope = ?").run(scope);
  },
  getAll: (scope: string, provider: string): Record<string, string> => {
    const rows = q<{ key: string; value: string }>(
      "SELECT key, value FROM integration_configs WHERE scope = ? AND provider = ?",
    ).all(scope, provider);
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  },
  set: (scope: string, provider: string, key: string, value: string): void => {
    q(
      `INSERT INTO integration_configs (scope, provider, key, value)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (scope, provider, key) DO UPDATE SET value = excluded.value`,
    ).run(scope, provider, key, value);
  },
};

export const diffCommentStmts = {
  delete: (id: string, threadId: string): void => {
    q("DELETE FROM diff_comments WHERE id = ? AND thread_id = ?").run(id, threadId);
  },
  deleteByThread: (threadId: string): void => {
    q("DELETE FROM diff_comments WHERE thread_id = ?").run(threadId);
  },
  insert: (comment: DiffComment): void => {
    q(
      `INSERT INTO diff_comments (id, thread_id, file_path, side, start_line, end_line, content, created_at)
       VALUES ($id, $threadId, $filePath, $side, $startLine, $endLine, $content, $createdAt)`,
    ).run({
      $content: comment.content,
      $createdAt: comment.createdAt,
      $endLine: comment.endLine,
      $filePath: comment.filePath,
      $id: comment.id,
      $side: comment.side,
      $startLine: comment.startLine,
      $threadId: comment.threadId,
    });
  },
  listByThread: (threadId: string): DiffComment[] =>
    q<DiffComment>(
      `SELECT id, thread_id AS threadId, file_path AS filePath, side,
              start_line AS startLine, end_line AS endLine,
              content, created_at AS createdAt
       FROM diff_comments WHERE thread_id = ? ORDER BY created_at ASC`,
    )
      .all(threadId)
      .map((row) => Object.assign({}, row)),
};

const PROJECT_COLS = `
  id, name,
  local_path  AS localPath,
  repo_url    AS repoUrl,
  base_branch AS baseBranch,
  created_at  AS createdAt
`;

export const projectStmts = {
  delete: {
    run: (id: string): void => {
      q("DELETE FROM projects WHERE id = ?").run(id);
    },
  },
  get: {
    get: (id: string): Project | null => {
      const row = q<Project>(`SELECT ${PROJECT_COLS} FROM projects WHERE id = ?`).get(id);
      // node:sqlite rows have a null prototype; hand callers an ordinary object.
      return row ? { ...row } : null;
    },
  },
  getByPath: {
    get: (localPath: string): Project | null => {
      const row = q<Project>(`SELECT ${PROJECT_COLS} FROM projects WHERE local_path = ?`).get(
        localPath,
      );
      return row ? { ...row } : null;
    },
  },
  insert: {
    run: (project: Project): void => {
      q(
        `INSERT INTO projects (id, name, local_path, repo_url, base_branch, created_at)
         VALUES ($id, $name, $localPath, $repoUrl, $baseBranch, $createdAt)`,
      ).run({
        $baseBranch: project.baseBranch,
        $createdAt: project.createdAt,
        $id: project.id,
        $localPath: project.localPath,
        $name: project.name,
        $repoUrl: project.repoUrl,
      });
    },
  },
  list: {
    all: (): Project[] =>
      q<Project>(`SELECT ${PROJECT_COLS} FROM projects ORDER BY name COLLATE NOCASE`)
        .all()
        // node:sqlite rows have a null prototype; hand callers ordinary objects.
        .map((row) => Object.assign({}, row)),
  },
  update: {
    run: (args: { $id: string; $name: string; $baseBranch: string }): void => {
      q("UPDATE projects SET name = $name, base_branch = $baseBranch WHERE id = $id").run(args);
    },
  },
};

// ─── Paired devices ───────────────────────────────────────────────────────────

export interface DeviceRow {
  id: string;
  /** base64url, 32 bytes: the device's TLS PSK. */
  secret: string;
  name: string;
  pairedAt: number;
  lastSeenAt: number | null;
}

const DEVICE_COLS = `
  id, secret, name, paired_at AS pairedAt, last_seen_at AS lastSeenAt
`;

export const deviceStmts = {
  byId: (id: string): DeviceRow | null => {
    const row = q<DeviceRow>(`SELECT ${DEVICE_COLS} FROM paired_devices WHERE id = ?`).get(id);
    return row ? { ...row } : null;
  },
  delete: (id: string): boolean => q("DELETE FROM paired_devices WHERE id = ?").run(id).changes > 0,
  list: (): DeviceRow[] =>
    q<DeviceRow>(`SELECT ${DEVICE_COLS} FROM paired_devices ORDER BY paired_at`)
      .all()
      .map((row) => ({ ...row })),
  touch: (id: string, at: number): void => {
    q("UPDATE paired_devices SET last_seen_at = ? WHERE id = ?").run(at, id);
  },
};

export const pairingTokenStmts = {
  insert: (id: string, secret: string, expiresAt: number): void => {
    q("INSERT INTO pairing_tokens (id, secret, expires_at) VALUES (?, ?, ?)").run(
      id,
      secret,
      expiresAt,
    );
  },
  /** The secret of a live token, without using it up. */
  peek: (id: string, now: number): string | null => {
    const row = q<{ secret: string }>(
      "SELECT secret FROM pairing_tokens WHERE id = ? AND expires_at > ?",
    ).get(id, now);
    return row?.secret ?? null;
  },
  /**
   * Uses up a live token and records the device it paired, in one transaction: a token
   * pairs one device, ever. `replaces` is a device the same client paired before.
   */
  redeem: (tokenId: string, now: number, device: DeviceRow, replaces: string | null): boolean =>
    inTransaction(() => {
      const row = q<{ expiresAt: number }>(
        "SELECT expires_at AS expiresAt FROM pairing_tokens WHERE id = ?",
      ).get(tokenId);
      q("DELETE FROM pairing_tokens WHERE id = ? OR expires_at <= ?").run(tokenId, now);
      if (!row || row.expiresAt <= now) {
        return false;
      }
      if (replaces !== null) {
        q("DELETE FROM paired_devices WHERE id = ?").run(replaces);
      }
      q(
        `INSERT INTO paired_devices (id, secret, name, paired_at, last_seen_at)
         VALUES ($id, $secret, $name, $pairedAt, $lastSeenAt)`,
      ).run({
        $id: device.id,
        $lastSeenAt: device.lastSeenAt,
        $name: device.name,
        $pairedAt: device.pairedAt,
        $secret: device.secret,
      });
      return true;
    }),
};
