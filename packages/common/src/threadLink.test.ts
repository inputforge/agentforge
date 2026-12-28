import { expect, test } from "vitest";

import { parseThreadLink, threadLink } from "./threadLink.ts";

test("round-trips a thread id", () => {
  const id = "0b9f6a3e-3f0c-4a7b-9f63-0c1f9d1f2a11";
  expect(parseThreadLink(threadLink(id))).toBe(id);
});

test.each([
  "agentforge://pair?host=a&port=1&token=b",
  "agentforge://thread/",
  "agentforge://thread/a/../b",
  "agentforge://thread/a?x=1",
  "https://example.com/thread/a",
])("rejects %s", (link) => {
  expect(parseThreadLink(link)).toBeNull();
});
