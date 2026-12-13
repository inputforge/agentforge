/**
 * Tests for the node:sqlite database layer.
 *
 * These run on vitest under Node because the database layer runs in Electron's main
 * process (Node 24.18):
 *
 *   vitest run packages/server/src/db/
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import type { Thread } from "@agentforge/common/types";
import {
  closeDb,
  diffCommentStmts,
  GLOBAL_SCOPE,
  initDb,
  integrationStmts,
  projectStmts,
  taskStmts,
  threadStmts,
} from "./database.ts";
import { migrations } from "./migrations/index.ts";
import {
  type DatabaseAdapter,
  type Migration,
  MigrationRunner,
  SqliteAdapter,
} from "./migrator.ts";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "agentforge-db-"));
  tempDirs.push(dir);
  return dir;
}

function dbFile(dataDir: string): string {
  return join(dataDir, "agentforge.db");
}

/**
 * node:sqlite hands back rows with a null prototype, and toStrictEqual compares
 * prototypes — copy rows before comparing them to object literals.
 */
function plain<T extends object>(rows: T[]): T[] {
  return rows.map((row) => Object.assign({}, row));
}

/** Read the DB over a second connection, so tests never depend on internals. */
function inspect<T>(repoPath: string, fn: (db: DatabaseSync) => T): T {
  const raw = new DatabaseSync(dbFile(repoPath));
  try {
    return fn(raw);
  } finally {
    raw.close();
  }
}

function seedProject(id = "p1", name = "one"): void {
  projectStmts.insert.run({
    baseBranch: "main",
    createdAt: 1,
    id,
    localPath: `/repos/${id}`,
    name,
    repoUrl: `git@github.com:acme/${name}.git`,
  });
}

function makeThread(id = "th1", overrides: Partial<Thread> = {}): Thread {
  return {
    agentType: "claude-code",
    archivedAt: null,
    assignment: null,
    baseBranch: null,
    branch: null,
    command: "claude-agent-acp",
    createdAt: 1000,
    cwd: "/repos/p1",
    id,
    initiative: null,
    mode: "local",
    planMode: false,
    projectId: "p1",
    sessionId: null,
    status: "idle",
    title: "title",
    unread: false,
    updatedAt: 1000,
    ...overrides,
  };
}

/** Threads need a project; the default one is seeded on first use. */
function seedThread(id = "th1", overrides: Partial<Thread> = {}): Thread {
  if (!overrides.projectId && !projectStmts.get.get("p1")) {
    seedProject();
  }
  const thread = makeThread(id, overrides);
  threadStmts.insert(thread);
  return thread;
}

function seedTask(id: string, threadId = "th1", position = 0): void {
  taskStmts.insert({
    assignee: "agent",
    createdAt: 1,
    externalRef: null,
    externalUrl: null,
    id,
    notes: "",
    position,
    source: "user",
    status: "todo",
    threadId,
    title: id,
    updatedAt: 1,
  });
}

describe("initDb", () => {
  afterEach(() => {
    closeDb();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("has no filesystem side effects at import time", () => {
    // The packaged Electron app is launched from the Finder with cwd "/", so an
    // import-time mkdir would target "/.agentforge" and fail before any code can
    // intervene. Import the module in a child process and assert it touches nothing.
    const probe = makeDataDir();
    const modulePath = fileURLToPath(new URL("./database.ts", import.meta.url));

    execFileSync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(modulePath)});`],
      { cwd: probe, stdio: "pipe" },
    );

    expect(readdirSync(probe)).toStrictEqual([]);
  });

  test("creates the database, applies pragmas and migrations", () => {
    const repo = makeDataDir();
    initDb(repo);

    expect(existsSync(dbFile(repo))).toBe(true);

    const journalMode = inspect(repo, (db) => db.prepare("PRAGMA journal_mode").get()) as {
      journal_mode: string;
    };
    expect(journalMode.journal_mode).toBe("wal");

    expect(
      plain(
        inspect(repo, (db) => db.prepare("SELECT name FROM _migrations ORDER BY name").all()) as {
          name: string;
        }[],
      ),
    ).toStrictEqual(migrations.map((m) => ({ name: m.name })));
  });

  test("applies every migration once and is a no-op on the second run", () => {
    const repo = makeDataDir();
    initDb(repo);

    const readApplied = (): { applied_at: number; name: string }[] =>
      plain(
        inspect(repo, (db) =>
          db.prepare("SELECT name, applied_at FROM _migrations ORDER BY name").all(),
        ) as { applied_at: number; name: string }[],
      );

    const first = readApplied();
    // Derived, not hardcoded: a literal count here fails on every migration added, which
    // says nothing about whether the migrator works.
    expect(first.length).toBe(migrations.length);

    closeDb();
    // A re-applied migration would hit the _migrations PRIMARY KEY and throw.
    initDb(repo);

    // Same rows, same applied_at: nothing re-ran.
    expect(readApplied()).toStrictEqual(first);
  });

  test("rejects a second open and rejects statements once closed", () => {
    const repo = makeDataDir();
    initDb(repo);
    expect(() => initDb(repo)).toThrow(/already open/);

    closeDb();
    expect(() => threadStmts.list()).toThrow(/not open/);
  });

  test("drops cached statements when the database is swapped", () => {
    // The statement cache is keyed by SQL text only; if it survived a reopen it
    // would hand back statements bound to the closed database.
    const first = makeDataDir();
    initDb(first);
    seedThread("t1");
    expect(threadStmts.list().length).toBe(1);

    closeDb();
    const second = makeDataDir();
    initDb(second);

    expect(threadStmts.list()).toStrictEqual([]);
    seedThread("t2");
    expect(threadStmts.get("t2")?.id).toBe("t2");
    expect(threadStmts.get("t1")).toBe(null);
  });
});

describe("statements", () => {
  let repo: string;

  beforeEach(() => {
    repo = makeDataDir();
    initDb(repo);
  });

  afterEach(() => {
    closeDb();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("round-trips a thread, mapping integer flags to booleans", () => {
    const thread = seedThread("th1", { planMode: true, title: "Fix login" });

    expect(threadStmts.get("th1")).toStrictEqual(thread);
    expect(Object.getPrototypeOf(threadStmts.get("th1"))).toBe(Object.prototype);
    expect(threadStmts.get("missing")).toBe(null);
  });

  test("updates thread fields", () => {
    seedThread("th1");

    threadStmts.setTitle("th1", "renamed");
    threadStmts.setStatus("th1", "running");
    threadStmts.setUnread("th1", true);
    threadStmts.setSessionId("th1", "sess-1");
    threadStmts.setPlanMode("th1", true);
    threadStmts.setWorktree("th1", "/repos/p1/.agentforge/worktrees/th1", "agent/th1", "main");
    threadStmts.setBaseBranch("th1", "develop");

    expect(threadStmts.get("th1")).toMatchObject({
      baseBranch: "develop",
      branch: "agent/th1",
      cwd: "/repos/p1/.agentforge/worktrees/th1",
      mode: "worktree",
      planMode: true,
      sessionId: "sess-1",
      status: "running",
      title: "renamed",
      unread: true,
    });
    expect(threadStmts.listRunning().map((t) => t.id)).toStrictEqual(["th1"]);

    expect(threadStmts.loadChatState("th1")).toBe(null);
    threadStmts.saveChatState("th1", '{"messages":[]}');
    expect(threadStmts.loadChatState("th1")).toBe('{"messages":[]}');
  });

  test("archive and unarchive are idempotent and move threads between lists", () => {
    seedThread("a", { updatedAt: 1 });
    seedThread("b", { unread: true, updatedAt: 2 });

    expect(threadStmts.list().map((t) => t.id)).toStrictEqual(["b", "a"]);

    expect(threadStmts.archive("b", 7000).changes).toBe(1);
    expect(threadStmts.archive("b", 8000).changes).toBe(0);
    expect(threadStmts.list().map((t) => t.id)).toStrictEqual(["a"]);
    expect(threadStmts.listArchived()[0]).toMatchObject({
      archivedAt: 7000,
      id: "b",
      unread: false,
    });

    expect(threadStmts.unarchive("b").changes).toBe(1);
    expect(threadStmts.unarchive("b").changes).toBe(0);
    expect(threadStmts.get("b")?.archivedAt).toBe(null);
  });

  test("orders tasks by position and joins in the project", () => {
    seedThread("th1");
    seedTask("second", "th1", 1);
    seedTask("first", "th1", 0);

    expect(taskStmts.listByThread("th1").map((t) => t.id)).toStrictEqual(["first", "second"]);
    expect(taskStmts.get("first")?.projectId).toBe("p1");
    expect(taskStmts.nextPosition("th1")).toBe(2);
    expect(taskStmts.nextPosition("empty")).toBe(0);

    taskStmts.update("second", { notes: "n", position: -1, status: "done", title: "moved" });
    expect(taskStmts.listByThread("th1").map((t) => t.id)).toStrictEqual(["second", "first"]);
    expect(taskStmts.get("second")).toMatchObject({ notes: "n", status: "done", title: "moved" });

    taskStmts.delete("first");
    expect(taskStmts.listByThread("th1").map((t) => t.id)).toStrictEqual(["second"]);
  });

  test("lists tasks of live threads only", () => {
    seedThread("live");
    seedThread("gone");
    seedTask("t1", "live");
    seedTask("t2", "gone");
    threadStmts.archive("gone", 1);

    expect(taskStmts.list().map((t) => t.id)).toStrictEqual(["t1"]);
  });

  test("rejects an unknown task status", () => {
    seedThread("th1");
    seedTask("t1");
    expect(() =>
      taskStmts.update("t1", {
        notes: "",
        position: 0,
        status: "blocked" as "todo",
        title: "t",
      }),
    ).toThrow(/CHECK/);
  });

  test("round-trips projects, sorted by name, as ordinary objects", () => {
    expect(projectStmts.list.all()).toStrictEqual([]);

    seedProject("p2", "Zeta");
    seedProject("p1", "alpha");

    expect(projectStmts.list.all().map((p) => p.name)).toStrictEqual(["alpha", "Zeta"]);
    expect(projectStmts.get.get("p1")).toStrictEqual({
      baseBranch: "main",
      createdAt: 1,
      id: "p1",
      localPath: "/repos/p1",
      name: "alpha",
      repoUrl: "git@github.com:acme/alpha.git",
    });
    expect(projectStmts.getByPath.get("/repos/p2")?.id).toBe("p2");
    expect(projectStmts.getByPath.get("/repos/missing")).toBe(null);
    expect(Object.getPrototypeOf(projectStmts.list.all()[0])).toBe(Object.prototype);

    projectStmts.update.run({ $baseBranch: "develop", $id: "p1", $name: "renamed" });
    expect(projectStmts.get.get("p1")).toMatchObject({ baseBranch: "develop", name: "renamed" });
  });

  test("rejects a second project at the same path", () => {
    seedProject("p1");
    expect(() =>
      projectStmts.insert.run({
        baseBranch: "main",
        createdAt: 2,
        id: "p-dup",
        localPath: "/repos/p1",
        name: "dup",
        repoUrl: "",
      }),
    ).toThrow(/UNIQUE/);
  });

  test("deleting a project cascades through its threads and tasks only", () => {
    seedProject("p1");
    seedProject("p2", "two");
    seedThread("th1");
    seedThread("th2", { projectId: "p2" });
    seedTask("t1", "th1");

    expect(threadStmts.listByProject("p1").map((t) => t.id)).toStrictEqual(["th1"]);

    projectStmts.delete.run("p1");

    expect(threadStmts.get("th1")).toBe(null);
    expect(taskStmts.get("t1")).toBe(null);
    expect(threadStmts.get("th2")?.projectId).toBe("p2");
  });

  test("keeps integration config separate per scope and provider", () => {
    expect(integrationStmts.getAll(GLOBAL_SCOPE, "github")).toStrictEqual({});

    integrationStmts.set(GLOBAL_SCOPE, "github", "owner", "acme");
    integrationStmts.set(GLOBAL_SCOPE, "linear", "teamId", "T1");
    integrationStmts.set("p1", "github", "owner", "other");
    integrationStmts.set("p1", "github", "repo", "thing");

    expect(integrationStmts.getAll(GLOBAL_SCOPE, "github")).toStrictEqual({ owner: "acme" });
    expect(integrationStmts.getAll("p1", "github")).toStrictEqual({
      owner: "other",
      repo: "thing",
    });

    integrationStmts.set("p1", "github", "owner", "third");
    expect(integrationStmts.getAll("p1", "github").owner).toBe("third");

    integrationStmts.deleteAll("p1", "github");
    expect(integrationStmts.getAll("p1", "github")).toStrictEqual({});
    expect(integrationStmts.getAll(GLOBAL_SCOPE, "github")).toStrictEqual({ owner: "acme" });

    integrationStmts.set("p1", "linear", "teamId", "T2");
    integrationStmts.deleteScope("p1");
    expect(integrationStmts.getAll("p1", "linear")).toStrictEqual({});
    expect(integrationStmts.getAll(GLOBAL_SCOPE, "linear")).toStrictEqual({ teamId: "T1" });
  });

  test("round-trips diff comments", () => {
    seedThread("th1");
    const comment = {
      content: "nit: rename",
      createdAt: 4000,
      endLine: 12,
      filePath: "src/index.ts",
      id: "c1",
      side: "additions" as const,
      startLine: 10,
      threadId: "th1",
    };
    diffCommentStmts.insert(comment);

    const comments = diffCommentStmts.listByThread("th1");
    expect(comments).toStrictEqual([comment]);
    expect(Object.getPrototypeOf(comments[0])).toBe(Object.prototype);

    diffCommentStmts.delete("c1", "other-thread");
    expect(diffCommentStmts.listByThread("th1").length, "delete is scoped to its thread").toBe(1);

    diffCommentStmts.delete("c1", "th1");
    expect(diffCommentStmts.listByThread("th1")).toStrictEqual([]);

    diffCommentStmts.insert({ ...comment, id: "c2" });
    diffCommentStmts.deleteByThread("th1");
    expect(diffCommentStmts.listByThread("th1")).toStrictEqual([]);
  });

  test("enforces foreign keys", () => {
    expect(() => seedTask("t1", "ghost")).toThrow(/FOREIGN KEY/i);
  });
});

describe("SqliteAdapter.transaction", () => {
  let db: DatabaseSync;
  let adapter: DatabaseAdapter;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    adapter = new SqliteAdapter(db);
  });

  afterEach(() => {
    db.close();
  });

  function tableExists(name: string): boolean {
    return (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !==
      undefined
    );
  }

  test("commits work done inside the callback", () => {
    adapter.transaction(() => {
      adapter.run("CREATE TABLE t (id TEXT)");
      adapter.run("INSERT INTO t (id) VALUES (?)", "x");
    });

    expect(db.isTransaction).toBe(false);
    expect(adapter.query<{ id: string }>("SELECT id FROM t").map((row) => row.id)).toStrictEqual([
      "x",
    ]);
  });

  test("query returns node:sqlite's null-prototype rows unchanged", () => {
    adapter.run("CREATE TABLE t (id TEXT)");
    adapter.run("INSERT INTO t (id) VALUES (?)", "x");

    // Documented, not accidental: MigrationRunner only reads properties off these
    // rows, which works on a null prototype. Anything reaching for hasOwnProperty
    // or a prototype method must copy the row first.
    const [row] = adapter.query<{ id: string }>("SELECT id FROM t");
    expect(Object.getPrototypeOf(row)).toBe(null);
    expect(row?.id).toBe("x");
  });

  test("rolls back everything and rethrows when the callback throws", () => {
    adapter.run("CREATE TABLE keep (id TEXT)");
    adapter.run("INSERT INTO keep (id) VALUES (?)", "before");

    const boom = new Error("boom");
    // The original assertion was `assert.throws(fn, (error) => error === boom)`: the
    // rethrow must be the very same Error object, not a lookalike. `toThrow(boom)`
    // would only compare messages, so capture the throw and compare identity.
    let thrown: unknown;
    try {
      adapter.transaction(() => {
        adapter.run("INSERT INTO keep (id) VALUES (?)", "during");
        adapter.run("CREATE TABLE gone (id TEXT)");
        throw boom;
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(boom);

    expect(db.isTransaction, "no transaction may be left open").toBe(false);
    expect(tableExists("gone"), "DDL must roll back").toBe(false);
    expect(
      adapter.query<{ id: string }>("SELECT id FROM keep").map((row) => row.id),
      "the INSERT inside the transaction must roll back too",
    ).toStrictEqual(["before"]);
  });

  test("joins an enclosing transaction instead of nesting BEGIN", () => {
    adapter.transaction(() => {
      adapter.run("CREATE TABLE outer_t (id TEXT)");
      adapter.transaction(() => {
        adapter.run("CREATE TABLE inner_t (id TEXT)");
      });
    });

    expect(tableExists("outer_t")).toBe(true);
    expect(tableExists("inner_t")).toBe(true);
  });

  test("an outer rollback discards a nested transaction's work", () => {
    expect(() => {
      adapter.transaction(() => {
        adapter.transaction(() => {
          adapter.run("CREATE TABLE inner_t (id TEXT)");
        });
        throw new Error("outer failed");
      });
    }).toThrow(/outer failed/);

    expect(db.isTransaction).toBe(false);
    expect(tableExists("inner_t")).toBe(false);
  });
});

describe("MigrationRunner", () => {
  let db: DatabaseSync;
  let adapter: DatabaseAdapter;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    adapter = new SqliteAdapter(db);
  });

  afterEach(() => {
    db.close();
  });

  const good: Migration = {
    name: "001_good",
    up(migrationDb) {
      migrationDb.run("CREATE TABLE good (id TEXT)");
    },
  };

  const bad: Migration = {
    name: "002_bad",
    up(migrationDb) {
      migrationDb.run("CREATE TABLE half_done (id TEXT)");
      throw new Error("migration exploded");
    },
  };

  function appliedNames(): string[] {
    return adapter
      .query<{ name: string }>("SELECT name FROM _migrations ORDER BY name")
      .map((row) => row.name);
  }

  test("applies pending migrations and skips applied ones", () => {
    new MigrationRunner(adapter).run([good]);
    expect(appliedNames()).toStrictEqual(["001_good"]);

    let secondRun = 0;
    new MigrationRunner(adapter).run([
      good,
      {
        name: "002_more",
        up(migrationDb) {
          secondRun += 1;
          migrationDb.run("CREATE TABLE more (id TEXT)");
        },
      },
    ]);

    expect(secondRun, "only the pending migration runs").toBe(1);
    expect(appliedNames()).toStrictEqual(["001_good", "002_more"]);
  });

  test("a throwing migration leaves the DB unchanged and is not recorded", () => {
    expect(() => new MigrationRunner(adapter).run([good, bad])).toThrow(/migration exploded/);

    expect(db.isTransaction).toBe(false);
    // The earlier migration committed in its own transaction and stands.
    expect(appliedNames()).toStrictEqual(["001_good"]);
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name = 'half_done'").get(),
      "the failed migration's DDL must be rolled back",
    ).toBe(undefined);

    // The failure is not sticky: the DB is usable and the migration can be retried.
    new MigrationRunner(adapter).run([
      good,
      {
        name: "002_bad",
        up(migrationDb) {
          migrationDb.run("CREATE TABLE half_done (id TEXT)");
        },
      },
    ]);
    expect(appliedNames()).toStrictEqual(["001_good", "002_bad"]);
  });
});
