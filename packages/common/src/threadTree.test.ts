import { expect, test } from "vitest";
import { threadTree } from "./threadTree.ts";

test("groups children once under a live parent while keeping missing parents and cycles navigable", () => {
  const items = [
    { id: "grandchild", parentThreadId: "child" },
    { id: "child", parentThreadId: "parent" },
    { id: "orphan", parentThreadId: "archived" },
    { id: "sibling", parentThreadId: "parent" },
    { id: "parent" },
    { id: "cycle", parentThreadId: "cycle" },
  ];
  expect(threadTree(items).map(({ thread, depth }) => [thread.id, depth])).toEqual([
    ["orphan", 0],
    ["parent", 0],
    ["child", 1],
    ["grandchild", 2],
    ["sibling", 1],
    ["cycle", 0],
  ]);
});
