import type { Migration } from "../migrator.ts";

export default {
  name: "003_project_docs",
  up(db) {
    db.run(`
      CREATE TABLE project_doc_revisions (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        doc_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision > 0),
        title TEXT NOT NULL,
        markdown TEXT NOT NULL,
        author TEXT NOT NULL,
        author_thread_id TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, doc_id, revision)
      ) WITHOUT ROWID
    `);
  },
} satisfies Migration;
