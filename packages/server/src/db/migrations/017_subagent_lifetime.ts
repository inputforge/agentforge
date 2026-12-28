import type { Migration } from "../migrator.ts";

export default {
  name: "017_subagent_lifetime",
  up(db) {
    db.run(`ALTER TABLE delegations ADD COLUMN lifetime TEXT NOT NULL DEFAULT 'persistent'
      CHECK (lifetime IN ('persistent', 'disposable'))`);
    // A disposable session is a transcript owned by its parent. Retire it in the
    // same write as its result, including after a crash during startup.
    db.run(`CREATE TRIGGER retire_disposable AFTER UPDATE OF finishedAt ON delegations
      WHEN NEW.lifetime = 'disposable' AND NEW.finishedAt IS NOT NULL
      BEGIN
        UPDATE threads SET archived_at = NEW.finishedAt, unread = 0, session_id = NULL,
          status = CASE WHEN NEW.status = 'failed' THEN 'error' ELSE 'idle' END
        WHERE id = NEW.threadId;
      END`);
    db.run(`CREATE TRIGGER delete_disposable BEFORE DELETE ON threads
      BEGIN
        DELETE FROM threads WHERE id IN
          (SELECT threadId FROM delegations WHERE parentId = OLD.id AND lifetime = 'disposable');
      END`);
  },
} satisfies Migration;
