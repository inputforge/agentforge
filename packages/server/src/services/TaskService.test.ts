import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb, initDb, projectStmts, taskStmts, threadStmts } from "../db/index.ts";
import { taskService, workOnTaskPrompt } from "./TaskService.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "af-tasks-"));
  initDb(dir);
  projectStmts.insert.run({
    baseBranch: "main",
    createdAt: 1,
    id: "p1",
    localPath: "/repo",
    name: "p",
    repoUrl: "",
  });
  threadStmts.insert({
    agentType: "claude-code",
    archivedAt: null,
    assignment: null,
    baseBranch: null,
    branch: null,
    command: "c",
    createdAt: 1,
    cwd: "/repo",
    id: "th1",
    initiative: null,
    mode: "local",
    planMode: false,
    projectId: "p1",
    sessionId: null,
    status: "idle",
    title: "t",
    unread: false,
    updatedAt: 1,
  });
});

afterEach(() => {
  closeDb();
  rmSync(dir, { force: true, recursive: true });
});

const summary = () => taskStmts.listByThread("th1").map((t) => [t.source, t.title, t.status]);

describe("syncPlan", () => {
  it("mirrors the plan by position and leaves other tasks alone", () => {
    taskService.create("th1", { source: "user", title: "mine" });
    taskService.syncPlan("th1", [
      { content: "read code", status: "completed" },
      { content: "write fix", status: "in_progress" },
      { content: "add test", status: "pending" },
    ]);
    expect(summary()).toStrictEqual([
      ["user", "mine", "todo"],
      ["plan", "read code", "done"],
      ["plan", "write fix", "in_progress"],
      ["plan", "add test", "todo"],
    ]);

    const ids = taskStmts.listByThread("th1").map((t) => t.id);
    taskService.syncPlan("th1", [
      { content: "read code", status: "completed" },
      { content: "write the fix", status: "completed" },
    ]);
    expect(summary()).toStrictEqual([
      ["user", "mine", "todo"],
      ["plan", "read code", "done"],
      ["plan", "write the fix", "done"],
    ]);
    // A renamed entry keeps its task, so a card does not jump on the board.
    expect(taskStmts.listByThread("th1")[2]?.id).toBe(ids[2]);
  });

  it("does not touch plan-mode units", () => {
    taskService.replacePlanUnits("th1", [{ body: "b", number: 1, title: "Unit one" }]);
    taskService.syncPlan("th1", []);
    expect(summary()).toStrictEqual([["plan", "Unit one", "todo"]]);
  });
});

describe("replacePlanUnits", () => {
  it("replaces the previous plan's units", () => {
    taskService.replacePlanUnits("th1", [{ body: "a", number: 1, title: "Old" }]);
    taskService.replacePlanUnits("th1", [
      { body: "b", number: 1, title: "New one" },
      { body: "c", number: 2, title: "New two" },
    ]);
    expect(summary().map(([, title]) => title)).toStrictEqual(["New one", "New two"]);
    expect(taskStmts.listByThread("th1")[1]?.externalRef).toBe("unit:2");
  });
});

describe("importIssues", () => {
  it("imports each issue once", () => {
    const issue = {
      body: "steps",
      key: "#12",
      provider: "github" as const,
      title: "Crash on save",
      url: "https://github.com/acme/app/issues/12",
    };
    expect(taskService.importIssues("th1", [issue, issue])).toHaveLength(1);
    expect(taskService.importIssues("th1", [issue])).toHaveLength(0);

    const [task] = taskStmts.listByThread("th1");
    expect(task).toMatchObject({ notes: "steps", source: "issue", title: "#12 Crash on save" });
    expect(workOnTaskPrompt(task!)).toContain(issue.url);
  });
});

describe("create", () => {
  it("requires a title and a known status", () => {
    expect(() => taskService.create("th1", { source: "user", title: "  " })).toThrow(/title/);
    expect(() =>
      taskService.create("th1", { source: "user", status: "later" as "todo", title: "x" }),
    ).toThrow(/status/);
  });

  it("is the agent's unless handed to the user", () => {
    expect(taskService.create("th1", { source: "user", title: "mine" }).assignee).toBe("agent");
    expect(
      taskService.create("th1", { assignee: "user", source: "agent", title: "approve" }).assignee,
    ).toBe("user");
  });
});
