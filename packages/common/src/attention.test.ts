import { describe, expect, it } from "vitest";

import { countNeedsAttention, threadNeedsAttention } from "./attention.ts";
import type { Thread } from "./types.ts";

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    agentType: "claude-code",
    archivedAt: null,
    assignment: null,
    baseBranch: null,
    branch: null,
    command: "claude-agent-acp",
    createdAt: 1,
    cwd: "/repo",
    id: "t1",
    initiative: null,
    mode: "local",
    planMode: false,
    projectId: "p1",
    sessionId: null,
    status: "idle",
    title: "t",
    unread: false,
    updatedAt: 1,
    ...overrides,
  };
}

describe("threadNeedsAttention", () => {
  it("is quiet for an idle, read thread", () => {
    expect(threadNeedsAttention(thread())).toBe(false);
  });

  it("flags a finished turn nobody has seen", () => {
    expect(threadNeedsAttention(thread({ unread: true }))).toBe(true);
  });

  it("flags a dead agent even when read", () => {
    expect(threadNeedsAttention(thread({ status: "error" }))).toBe(true);
  });

  it("does not flag a running agent", () => {
    expect(threadNeedsAttention(thread({ status: "running" }))).toBe(false);
  });

  it("ignores archived threads", () => {
    expect(threadNeedsAttention(thread({ archivedAt: 5, unread: true }))).toBe(false);
  });

  it("keeps a coordinator decision visible after the conversation is read", () => {
    expect(
      threadNeedsAttention(
        thread({
          initiative: {
            goal: "Build import",
            decision: { id: "decision", question: "Which format?", options: [] },
          },
        }),
      ),
    ).toBe(true);
  });
});

it("leaves settled and snoozed threads out", () => {
  expect(threadNeedsAttention(thread({ settledAt: 1, status: "error" }))).toBe(false);
  expect(threadNeedsAttention(thread({ snoozedUntil: 1, unread: true }))).toBe(false);
});

describe("countNeedsAttention", () => {
  it("counts each thread once", () => {
    const threads = [
      thread({ id: "a", status: "error", unread: true }),
      thread({ id: "b", unread: true }),
      thread({ id: "c" }),
    ];
    expect(countNeedsAttention(threads)).toBe(2);
  });
});
