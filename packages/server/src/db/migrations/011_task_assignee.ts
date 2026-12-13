import type { Migration } from "../migrator.ts";

export default {
  name: "011_task_assignee",
  up(db) {
    db.run(`
      ALTER TABLE tasks ADD COLUMN assignee TEXT NOT NULL DEFAULT 'agent'
        CHECK (assignee IN ('agent', 'user'))
    `);
    db.run("CREATE INDEX idx_tasks_assignee ON tasks (assignee) WHERE assignee = 'user'");
  },
} satisfies Migration;
