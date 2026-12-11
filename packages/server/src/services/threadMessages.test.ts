import { describe, expect, it } from "vitest";

import type { Thread, ThreadChatState } from "@agentforge/common/types";
import { initiativeInstructions } from "./initiativePrompts.ts";
import { lastReply, promptForAgent, recentTurns } from "./threadMessages.ts";

const sender = { id: "th-1", title: "Refactor auth" } as Thread;

function chat(partial: Partial<ThreadChatState>): ThreadChatState {
  return {
    lastError: null,
    messages: [],
    plan: null,
    queued: [],
    sessionId: null,
    status: "idle",
    threadId: "th-2",
    toolCalls: [],
    updatedAt: 0,
    userMessages: [],
    ...partial,
  };
}

describe("thread prompts", () => {
  it("names the sender and how to reply", () => {
    const prompt = promptForAgent("Is the token cache still used?", {
      kind: "agent",
      action: "message",
      sender,
    });

    expect(prompt).toContain('"Refactor auth" (threadId: th-1)');
    expect(prompt).toContain("Is the token cache still used?");
    expect(prompt).toContain("send_message to threadId th-1");
  });

  it("tells a delegated thread who started it", () => {
    const prompt = promptForAgent("Write the migration", {
      kind: "agent",
      action: "delegation",
      sender,
    });

    expect(prompt).toMatch(/^\[Started by AgentForge thread "Refactor auth"/);
    expect(prompt).toContain("Write the migration");
  });

  it("gives coordinators concise guidance without duplicating the user's goal", () => {
    const coordinator: Thread = {
      ...sender,
      initiative: { decision: null, goal: "Ship the import" },
    };
    expect(initiativeInstructions(coordinator, "Ship the import")).not.toContain("Ship the import");
    const followup = initiativeInstructions(coordinator, "How is it going?");
    expect(followup).toContain("Goal: Ship the import");
    expect(followup).toContain("one to three short bullets");
    expect(followup).not.toContain("How is it going?");
    expect(initiativeInstructions(sender, "How is it going?")).toBeUndefined();
  });
});

describe("recentTurns", () => {
  const state = chat({
    messages: [
      { id: "m1", seq: 2, text: "first reply" },
      { id: "m2", seq: 5, text: "second," },
      { id: "m3", seq: 7, text: "continued" },
    ],
    userMessages: [
      { id: "u1", seq: 1, userText: "first" },
      { id: "u2", seq: 3, userText: "second" },
    ],
  });

  it("pairs each prompt with the messages of its turn", () => {
    expect(recentTurns(state, 5)).toEqual([
      { prompt: "first", reply: "first reply" },
      { prompt: "second", reply: "second,\n\ncontinued" },
    ]);
  });

  it("keeps only the latest turns", () => {
    expect(recentTurns(state, 1)).toEqual([{ prompt: "second", reply: "second,\n\ncontinued" }]);
  });

  it("keeps the end of a long reply", () => {
    const long = `${"x".repeat(5000)}conclusion`;
    const [turn] = recentTurns(
      chat({
        messages: [{ id: "m", seq: 2, text: long }],
        userMessages: [{ id: "u", seq: 1, userText: "go" }],
      }),
      1,
    );

    expect(turn.reply.endsWith("conclusion")).toBe(true);
    expect(turn.reply.length).toBeLessThan(long.length);
  });

  it("has no reply before the agent spoke", () => {
    expect(lastReply(chat({}))).toBeNull();
    expect(lastReply(chat({ userMessages: [{ id: "u", seq: 1, userText: "go" }] }))).toBeNull();
  });
});
