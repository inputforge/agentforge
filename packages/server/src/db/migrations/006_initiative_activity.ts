import type { Migration } from "../migrator.ts";

export default {
  name: "006_initiative_activity",
  up(db) {
    db.run(`
      CREATE TABLE initiative_activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        coordinator_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        author TEXT NOT NULL,
        body TEXT NOT NULL,
        thread_id TEXT,
        thread_title TEXT,
        task_id TEXT,
        task_title TEXT,
        doc_id TEXT,
        doc_title TEXT
      );
      CREATE INDEX initiative_activity_by_coordinator ON initiative_activity(coordinator_id, id);
    `);
  },
} satisfies Migration;
