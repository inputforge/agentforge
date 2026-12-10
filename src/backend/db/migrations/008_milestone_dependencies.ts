import type { Migration } from "../migrator.ts";

export default {
  name: "008_milestone_dependencies",
  up(db) {
    db.run(`
      CREATE TABLE milestone_dependencies (
        milestone_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        prerequisite_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        PRIMARY KEY (milestone_id, prerequisite_id),
        CHECK (milestone_id <> prerequisite_id)
      ) WITHOUT ROWID;
      CREATE INDEX idx_milestone_prerequisite ON milestone_dependencies(prerequisite_id);
    `);
  },
} satisfies Migration;
