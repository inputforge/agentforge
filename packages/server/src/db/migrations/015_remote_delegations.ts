import type { Migration } from "../migrator.ts";

export default {
  name: "015_remote_delegations",
  up(db) {
    // Only the local end of a cross-machine assignment has a foreign key here.
    db.run(`CREATE TABLE remote_delegations (
 threadId TEXT PRIMARY KEY,
 localId TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
 serverId TEXT,
 parentId TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'created',
 createdAt INTEGER NOT NULL, startedAt INTEGER, finishedAt INTEGER, result TEXT
 )`);
    db.run("CREATE INDEX remote_pending ON remote_delegations(serverId,finishedAt)");
  },
} satisfies Migration;
