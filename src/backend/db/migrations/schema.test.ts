/**
 * Schema tests for the thread and task tables.
 *
 * These assert the *constraints*, not just that the DDL ran: a FK or CHECK that silently is
 * not enforced looks identical to one that is until bad data lands. `PRAGMA foreign_keys` is
 * per-connection, so it is set explicitly here.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb, initDb } from "../database.ts";

let dir: string;
let db: DatabaseSync;

function seedThread(id: string, mode = "local"): void {
  db.prepare(
    "INSERT OR IGNORE INTO projects (id,name,local_path,created_at) VALUES ('p1','p','/repo',1)",
  ).run();
  db.prepare(
    `INSERT INTO threads (id,project_id,title,agent_type,command,mode,cwd,created_at,updated_at)
     VALUES (?,'p1','t','claude-code','c',?,'/repo',1,1)`,
  ).run(id, mode);
}

function seedTask(id: string, threadId: string, source = "user", status = "todo"): void {
  db.prepare(
    `INSERT INTO tasks (id,thread_id,title,status,source,position,created_at,updated_at)
     VALUES (?,?,'t',?,?,0,1,1)`,
  ).run(id, threadId, status, source);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "af-schema-"));
  initDb(dir);
  db = new DatabaseSync(join(dir, "agentforge.db"));
  db.exec("PRAGMA foreign_keys = ON;");
});

afterEach(() => {
  db.close();
  closeDb();
  rmSync(dir, { force: true, recursive: true });
});

describe("threads", () => {
  it("rejects an unknown mode", () => {
    expect(() => seedThread("t1", "cloud")).toThrow(/CHECK/);
  });

  it("requires a project", () => {
    expect(() =>
      db
        .prepare(
          `INSERT INTO threads (id,project_id,title,agent_type,command,mode,cwd,created_at,updated_at)
           VALUES ('t1','ghost','t','claude-code','c','local','/repo',1,1)`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY/);
  });
});

describe("tasks", () => {
  it("rejects an unknown source or status", () => {
    seedThread("th1");
    expect(() => seedTask("a", "th1", "email")).toThrow(/CHECK/);
    expect(() => seedTask("b", "th1", "user", "blocked")).toThrow(/CHECK/);
  });

  it("is removed with its thread, and comments with it", () => {
    seedThread("th1");
    seedTask("a", "th1");
    db.prepare(
      `INSERT INTO diff_comments (id,thread_id,file_path,end_line,content,created_at)
       VALUES ('c1','th1','f',1,'x',1)`,
    ).run();

    db.prepare("DELETE FROM threads WHERE id = 'th1'").run();

    expect(db.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM diff_comments").get()).toEqual({ n: 0 });
  });
});
