import type { Migration } from "../migrator.ts";

export default {
  name: "009_initiative_handoffs",
  up(db) {
    db.run("ALTER TABLE initiative_activity ADD COLUMN recipient_thread_id TEXT");
    db.run("ALTER TABLE initiative_activity ADD COLUMN recipient_title TEXT");
    db.run("ALTER TABLE initiative_activity ADD COLUMN acknowledged_at INTEGER");
    db.run(`
      CREATE INDEX idx_pending_handoffs ON initiative_activity(coordinator_id, recipient_thread_id, id)
        WHERE recipient_thread_id IS NOT NULL AND acknowledged_at IS NULL
    `);
    db.run(
      "CREATE INDEX IF NOT EXISTS initiative_activity_by_coordinator ON initiative_activity(coordinator_id, id)",
    );
  },
} satisfies Migration;
