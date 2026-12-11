import { MultiFileDiff } from "@pierre/diffs/react";
import { useMemo } from "react";

import type { ToolCallDiff } from "../../types";

// The chat shows a handful of small edits; a worker pool would cost more than it saves.
const OPTIONS = { diffStyle: "unified", theme: "pierre-dark" } as const;

function fileName(path: string): string {
  return path.split("/").slice(-3).join("/");
}

function DiffBlock({ diff }: { diff: ToolCallDiff }) {
  const name = fileName(diff.path);
  const oldFile = useMemo(() => ({ contents: diff.oldText ?? "", name }), [diff.oldText, name]);
  const newFile = useMemo(() => ({ contents: diff.newText, name }), [diff.newText, name]);
  return (
    <div className="max-h-80 overflow-auto rounded border border-line font-mono text-xs">
      <MultiFileDiff disableWorkerPool oldFile={oldFile} newFile={newFile} options={OPTIONS} />
    </div>
  );
}

/** The changes an edit tool reported, in the same viewer as the Diff panel. */
export function ToolCallDiffs({ diffs }: { diffs: ToolCallDiff[] }) {
  return (
    <div className="flex flex-col gap-2">
      {diffs.map((diff, i) => (
        // An edit can touch the same file twice; the position keeps the keys apart.
        // oxlint-disable-next-line no-array-index-key
        <DiffBlock key={`${i}:${diff.path}`} diff={diff} />
      ))}
    </div>
  );
}

/** Lines added and removed, counted the cheap way: an edit's texts are its hunks. */
export function diffStats(diffs: ToolCallDiff[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const diff of diffs) {
    const before = diff.oldText ? diff.oldText.split("\n") : [];
    const after = diff.newText.split("\n");
    const kept = new Set(before);
    added += after.filter((line) => !kept.has(line)).length;
    const now = new Set(after);
    removed += before.filter((line) => !now.has(line)).length;
  }
  return { added, removed };
}
