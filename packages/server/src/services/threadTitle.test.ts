import { expect, test } from "vitest";

import type { ThreadChatState } from "@agentforge/common/types";
import { titleFromReply, titlePrompt } from "./threadTitle.ts";

function chat(prompts: string[], reply?: string): ThreadChatState {
  return {
    lastError: null,
    messages: reply ? [{ id: "m", seq: 9, text: reply }] : [],
    plan: null,
    queued: [],
    sessionId: null,
    status: "idle",
    threadId: "t",
    toolCalls: [],
    updatedAt: 1,
    userMessages: prompts.map((userText, index) => ({
      id: String(index),
      origin: { kind: "user" },
      seq: index,
      userText,
    })),
  } as ThreadChatState;
}

test("describes the first request, the recent ones and the last reply", () => {
  const prompt = titlePrompt(chat(["first", "second", "third", "fourth", "fifth"], "done"))!;
  expect(prompt).toContain("<user>\nfirst\n</user>");
  expect(prompt).not.toContain("second");
  expect(prompt).toContain("fifth");
  expect(prompt).toContain("<agent>\ndone\n</agent>");
  expect(titlePrompt(chat([]))).toBeNull();
});

test.each([
  ['"Fix the login redirect."', "Fix the login redirect"],
  ["\n**Title: Fix the login redirect**\nBecause…", "Fix the login redirect"],
  ["Fix the login redirect", "Fix the login redirect"],
])("cleans %j", (reply, title) => {
  expect(titleFromReply(reply)).toBe(title);
});

test("rejects an empty reply and clips a long one", () => {
  expect(() => titleFromReply(' ""\n')).toThrow(/title/);
  expect(titleFromReply("a".repeat(200))).toHaveLength(72);
});
