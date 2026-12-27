import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MigrationRunner, SqliteAdapter } from "../migrator.ts";
import { migrations } from "./registry.ts";

let db: DatabaseSync;

function migrate(count: number): void {
  new MigrationRunner(new SqliteAdapter(db)).run(migrations.slice(0, count));
}

beforeEach(() => {
  // As initDb does: foreign keys stay off until the schema is final. node:sqlite turns them on.
  db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
  migrate(migrations.findIndex(({ name }) => name === "013_system_thread"));
  db.exec(`
    INSERT INTO projects (id, name, local_path, created_at) VALUES ('p1', 'p', '/repo', 1);
    INSERT INTO threads (id, project_id, title, agent_type, command, mode, cwd, created_at, updated_at)
      VALUES ('t1', 'p1', 'Coordinator', 'claude-code', 'c', 'local', '/repo', 1, 1);
    INSERT INTO threads (id, project_id, title, agent_type, command, mode, cwd, created_at, updated_at, coordinator_id)
      VALUES ('t2', 'p1', 'Worker', 'claude-code', 'c', 'local', '/repo', 1, 1, 't1');
    INSERT INTO tasks (id, thread_id, title, status, source, position, created_at, updated_at)
      VALUES ('k1', 't1', 'Task', 'todo', 'user', 0, 1, 1);
  `);
  migrate(migrations.length);
  db.exec("PRAGMA foreign_keys = ON;");
});

afterEach(() => db.close());

it("refuses to rebuild with foreign keys on", () => {
  const strict = new DatabaseSync(":memory:");
  expect(() => new MigrationRunner(new SqliteAdapter(strict)).run(migrations)).toThrow(
    /foreign keys off/,
  );
  strict.close();
});

describe("013_system_thread", () => {
  it("keeps every thread and what hangs off them", () => {
    expect(db.prepare("SELECT id, coordinator_id FROM threads ORDER BY id").all()).toEqual([
      { coordinator_id: null, id: "t1" },
      { coordinator_id: "t1", id: "t2" },
    ]);
    expect(db.prepare("SELECT id FROM tasks").all()).toEqual([{ id: "k1" }]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name = 'idx_threads_project'").get(),
    ).toBeDefined();
  });

  it("allows a thread with no project, and still rejects an unknown one", () => {
    const insert = db.prepare(
      `INSERT INTO threads (id, project_id, title, agent_type, command, mode, cwd, created_at, updated_at)
       VALUES (?, ?, 't', 'claude-code', 'c', 'local', '/system', 1, 1)`,
    );
    insert.run("system", null);
    expect(() => insert.run("t3", "ghost")).toThrow(/FOREIGN KEY/);
  });

  it("still cascades a project's removal to its threads and their tasks", () => {
    db.exec("DELETE FROM projects WHERE id = 'p1'");
    expect(db.prepare("SELECT COUNT(*) AS n FROM threads").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 0 });
  });
});
