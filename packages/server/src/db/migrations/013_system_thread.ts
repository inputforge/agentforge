import type { Migration } from "../migrator.ts";

// The system chat is a thread outside every project, so `project_id` becomes nullable.
// SQLite cannot drop a NOT NULL in place: the table is rebuilt from its own DDL, which keeps
// every column added since the baseline. Runs with foreign keys off (database.ts), or
// dropping `threads` would cascade into tasks, comments and activity.
export default {
  name: "013_system_thread",
  up(db) {
    const [{ foreign_keys: enforced }] = db.query<{ foreign_keys: number }>("PRAGMA foreign_keys");
    if (enforced) {
      throw new Error("Rebuilding threads needs foreign keys off; it would cascade otherwise.");
    }
    const [table] = db.query<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'threads'",
    );
    const indexes = db.query<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'threads' AND sql IS NOT NULL",
    );
    const nullable = table.sql
      .replace(/^CREATE TABLE threads\b/, "CREATE TABLE threads_rebuilt")
      .replace(/\bproject_id\s+TEXT\s+NOT NULL\b/, "project_id TEXT");
    if (
      !nullable.startsWith("CREATE TABLE threads_rebuilt") ||
      /project_id\s+TEXT\s+NOT NULL/.test(nullable)
    ) {
      throw new Error("Unexpected threads schema; cannot make project_id nullable.");
    }
    db.run(nullable);
    db.run("INSERT INTO threads_rebuilt SELECT * FROM threads");
    db.run("DROP TABLE threads");
    db.run("ALTER TABLE threads_rebuilt RENAME TO threads");
    for (const { sql } of indexes) {
      db.run(sql);
    }
  },
} satisfies Migration;
