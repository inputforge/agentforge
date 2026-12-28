import type { Migration } from "../migrator.ts";

export default {
  name: "018_file_artifacts",
  up(db) {
    // Like document revisions, files survive a thread or its checkout being removed.
    db.run(`CREATE TABLE file_artifact_revisions (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0),
      thread_id TEXT NOT NULL,
      author TEXT NOT NULL,
      path TEXT NOT NULL,
      title TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      bytes BLOB NOT NULL,
      PRIMARY KEY (project_id, id, revision)
    ) WITHOUT ROWID`);
    db.run(`CREATE UNIQUE INDEX file_artifact_sources ON file_artifact_revisions
      (thread_id, path, revision)`);
  },
} satisfies Migration;
