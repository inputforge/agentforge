import type { Migration } from "../migrator.ts";

export default {
  name: "002_initiatives",
  up(db) {
    db.run("ALTER TABLE threads ADD COLUMN initiative_goal TEXT");
    db.run("ALTER TABLE threads ADD COLUMN initiative_decision TEXT");
    db.run(
      "ALTER TABLE threads ADD COLUMN coordinator_id TEXT REFERENCES threads(id) ON DELETE SET NULL",
    );
    db.run(
      "ALTER TABLE threads ADD COLUMN assignment_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL",
    );
    db.run("ALTER TABLE threads ADD COLUMN assignment_brief TEXT");
    db.run(
      "ALTER TABLE threads ADD COLUMN assignment_status TEXT CHECK (assignment_status IN ('blocked', 'ready'))",
    );
    db.run("ALTER TABLE threads ADD COLUMN assignment_summary TEXT");
    db.run("CREATE INDEX idx_threads_coordinator ON threads (coordinator_id)");
    db.run("CREATE INDEX idx_threads_assignment_task ON threads (assignment_task_id)");
  },
} satisfies Migration;
