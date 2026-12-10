import { describe, expect, it } from "vitest";

import { sequenceChat } from "./004_user_message_seq.ts";

describe("sequenceChat", () => {
  it("puts each prompt before the tool calls of its turn", () => {
    const chat = sequenceChat({
      messages: [
        { id: "m1", seq: 3 },
        { id: "m2", seq: 6 },
      ],
      toolCalls: [
        { id: "t1", seq: 1 },
        { id: "t2", seq: 2 },
        { id: "t3", seq: 4 },
        { id: "t4", seq: 5 },
      ],
      userMessages: [
        { agentStartIndex: 0, id: "u1" },
        { agentStartIndex: 0, id: "u2" },
        { agentStartIndex: 1, id: "u3" },
      ],
    } as never);

    const order = (
      [...chat.messages!, ...chat.toolCalls!, ...chat.userMessages!] as {
        id: string;
        seq: number;
      }[]
    )
      .toSorted((a, b) => a.seq - b.seq)
      .map((item) => item.id);
    expect(order).toEqual(["u1", "u2", "t1", "t2", "m1", "u3", "t3", "t4", "m2"]);
    expect(chat.userMessages!.every((user) => !("agentStartIndex" in user))).toBe(true);
  });
});
