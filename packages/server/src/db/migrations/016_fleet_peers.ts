import type { Migration } from "../migrator.ts";

export default {
  name: "016_fleet_peers",
  up(db) {
    db.run("ALTER TABLE paired_devices ADD COLUMN fleet_source TEXT");
    db.run("CREATE UNIQUE INDEX fleet_source_id ON paired_devices(fleet_source)");
    db.run(`CREATE TABLE fleet_peers (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL,
 deviceId TEXT NOT NULL, secret TEXT NOT NULL
 )`);
    db.run("ALTER TABLE remote_delegations ADD COLUMN sourceId TEXT");
  },
} satisfies Migration;
