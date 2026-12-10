import type { Migration } from "../migrator.ts";

export default {
  name: "007_assignment_verification",
  up(db) {
    db.run("ALTER TABLE threads ADD COLUMN verification TEXT");
    db.run(
      "CREATE INDEX idx_threads_verification ON threads (json_extract(verification, '$.coordinatorId')) WHERE verification IS NOT NULL",
    );
  },
} satisfies Migration;
