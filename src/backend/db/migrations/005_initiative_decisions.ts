import type { Migration } from "../migrator.ts";

export default {
  name: "005_initiative_decisions",
  up(db) {
    db.run(`
      UPDATE threads
      SET initiative_decision = json_object(
        'id', lower(hex(randomblob(16))),
        'question', initiative_decision,
        'options', json_array()
      )
      WHERE initiative_decision IS NOT NULL
    `);
  },
} satisfies Migration;
