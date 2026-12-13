import type { Migration } from "../migrator.ts";

// Devices now authenticate with a pre-shared secret instead of a public key, and the
// server needs the secret in full to complete a TLS-PSK handshake. Old pairings cannot be carried
// over: every device pairs again.
export default {
  name: "012_device_secrets",
  up(db) {
    db.run("DROP TABLE paired_devices");
    db.run("DELETE FROM pairing_tokens");
    db.run(`
      CREATE TABLE paired_devices (
        id           TEXT    PRIMARY KEY,
        secret       TEXT    NOT NULL,
        name         TEXT    NOT NULL,
        paired_at    INTEGER NOT NULL,
        last_seen_at INTEGER
      )
    `);
  },
} satisfies Migration;
