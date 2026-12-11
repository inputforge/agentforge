import type { Migration } from "../migrator.ts";

export default {
  name: "010_paired_devices",
  up(db) {
    db.run(`
      CREATE TABLE paired_devices (
        id           TEXT    PRIMARY KEY,
        public_key   TEXT    NOT NULL UNIQUE,
        name         TEXT    NOT NULL,
        paired_at    INTEGER NOT NULL,
        last_seen_at INTEGER
      )
    `);
    db.run(`
      CREATE TABLE pairing_tokens (
        id         TEXT    PRIMARY KEY,
        secret     TEXT    NOT NULL,
        expires_at INTEGER NOT NULL
      )
    `);
  },
} satisfies Migration;
