import { describe, expect, it } from "vitest";

import type { AcpMessage, AcpToolCall } from "../types";
import { buildTimeline, mergeTurns, type LocalTurn } from "./chatTimeline";

const prompt: LocalTurn = { id: "p", userText: "Review", seq: 1 };
const reply: AcpMessage = {
  id: "m",
  text: "Reviewed",
  seq: 6,
  completedAt: 5000,
  durationMs: 2400,
};
const call = (seq: number, status = "completed"): AcpToolCall => ({
  id: String(seq),
  seq,
  title: "Read file",
  kind: "read",
  status,
});

describe("conversation timeline", () => {
  it("folds completed work in sequence while preserving each step and the final reply", () => {
    const progress = { id: "progress", seq: 4, text: "Looking at the tests" };
    expect(buildTimeline([reply, progress], [call(5), call(2), call(3)], [prompt])).toMatchObject([
      { kind: "user", turn: prompt },
      {
        kind: "work",
        count: 3,
        durationMs: 2400,
        items: [
          { kind: "toolCalls", groups: [[call(2), call(3)]] },
          { kind: "message", message: progress },
          { kind: "toolCalls", groups: [[call(5)]] },
        ],
      },
      { kind: "message", message: reply },
    ]);
  });

  it.each(["failed", "in_progress", "pending", "cancelled"])(
    "keeps a %s tool call individually visible",
    (status) => {
      const steps = [call(2), call(3, status), call(4)];
      expect(buildTimeline([reply], steps, [prompt])).toMatchObject([
        { kind: "user" },
        { kind: "toolCalls", groups: steps.map((item) => [item]) },
        { kind: "message" },
      ]);
    },
  );

  it("leaves incomplete replies and history without turn timing expanded", () => {
    const steps = [call(2), call(3)];
    expect(buildTimeline([], steps, [prompt]).map((item) => item.kind)).toEqual([
      "user",
      "toolCalls",
    ]);
    expect(
      buildTimeline([{ id: "other", text: "Hello", seq: 5 }], steps, [prompt]).map(
        (item) => item.kind,
      ),
    ).toEqual(["user", "toolCalls", "message"]);
  });

  it("does not fold across automatic completion messages", () => {
    const result: LocalTurn = {
      id: "result",
      seq: 4,
      userText: "Done",
      origin: {
        kind: "agent",
        action: "result",
        outcome: "completed",
        sender: { id: "worker", title: "Review" },
        artifacts: [],
      },
    };
    expect(buildTimeline([reply], [call(2), call(3), call(5)], [prompt, result])).toMatchObject([
      { kind: "user" },
      { kind: "toolCalls" },
      { kind: "user", turn: result },
      { kind: "toolCalls" },
      { kind: "message" },
    ]);
  });

  it("reconciles optimistic messages while leaving unsent ones outside the ordered transcript", () => {
    const local = { id: "request", clientId: "request", userText: "Review" };
    const pending = { id: "pending", userText: "Next" };
    const placed = { ...prompt, clientId: "request" };
    const turns = mergeTurns([placed], [local, pending]);
    expect(turns).toEqual([placed, pending]);
    expect(buildTimeline([], [], turns)).toEqual([{ kind: "user", seq: 1, turn: placed }]);
  });
});
