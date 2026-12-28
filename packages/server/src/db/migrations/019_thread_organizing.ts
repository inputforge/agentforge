import type { Migration } from "../migrator.ts";

export default {
  name: "019_thread_organizing",
  up(db) {
    db.run(
      "ALTER TABLE threads ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1))",
    );
    db.run("ALTER TABLE threads ADD COLUMN settled_at INTEGER");
    db.run("ALTER TABLE threads ADD COLUMN snoozed_until INTEGER");
  },
} satisfies Migration;
