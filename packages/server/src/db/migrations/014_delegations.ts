import type { Migration } from "../migrator.ts";

export default {
  name: "014_delegations",
  up(db) {
    db.run(`CREATE TABLE delegations (
 threadId TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
 parentId TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('worker','scout','verifier')),
 status TEXT NOT NULL CHECK(status IN ('created','running','completed','failed','cancelled','interrupted')),
 createdAt INTEGER NOT NULL, startedAt INTEGER, finishedAt INTEGER, result TEXT
 )`);
    db.run("CREATE INDEX delegations_parent ON delegations(parentId,createdAt)");
  },
} satisfies Migration;
