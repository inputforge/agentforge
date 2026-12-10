import { describe, expect, it } from "vitest";

import { detailInput, extractDiffs, summarizeInput, summarizeResult } from "./toolCallSummary.ts";

describe("summarizeInput", () => {
  it("names what the tool acted on", () => {
    expect(summarizeInput({ command: "npm test\n  --run", description: "Run tests" })).toBe(
      "npm test --run",
    );
    expect(summarizeInput({ notes: "long", title: "Ship the picker" })).toBe("Ship the picker");
  });

  it("lists the fields of an input with no subject", () => {
    expect(summarizeInput({ threadIds: ["a", "b"], timeoutSeconds: 60 })).toBe(
      'threadIds: ["a","b"]  timeoutSeconds: 60',
    );
  });

  it("has nothing to say about an empty input", () => {
    expect(summarizeInput({})).toBeNull();
    expect(summarizeInput(undefined)).toBeNull();
  });
});

describe("detailInput", () => {
  it("pretty-prints the whole input", () => {
    expect(detailInput({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(detailInput({})).toBeNull();
  });
});

describe("summarizeResult", () => {
  it("drops the fence around tool output", () => {
    const update = {
      content: [{ content: { text: "```console\nok\n```", type: "text" }, type: "content" }],
    };
    expect(summarizeResult(update)).toBe("ok");
  });
});

describe("extractDiffs", () => {
  it("keeps the diff blocks of an edit", () => {
    expect(
      extractDiffs({
        content: [
          { newText: "b\n", oldText: "a\n", path: "/repo/x.ts", type: "diff" },
          { newText: "new\n", path: "/repo/y.ts", type: "diff" },
          { type: "content" },
        ],
      }),
    ).toEqual([
      { newText: "b\n", oldText: "a\n", path: "/repo/x.ts" },
      { newText: "new\n", oldText: null, path: "/repo/y.ts" },
    ]);
  });

  it("cuts a long file at a line boundary", () => {
    const line = `${"x".repeat(99)}\n`;
    const [diff] = extractDiffs({
      content: [{ newText: line.repeat(500), path: "/f", type: "diff" }],
    })!;
    expect(diff.newText.length).toBeLessThanOrEqual(12_000);
    expect(diff.newText.endsWith("x")).toBe(true);
  });

  it("is null without diffs", () => {
    expect(extractDiffs({ content: [] })).toBeNull();
  });
});
