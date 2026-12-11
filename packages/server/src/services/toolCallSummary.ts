import type { ToolCallDiff } from "@agentforge/common/types";

const INPUT_LIMIT = 400;
const DETAIL_LIMIT = 4000;
// A diff is for reading in the chat, and it is persisted with the conversation.
const DIFF_TEXT_LIMIT = 12_000;
const RESULT_LIMIT = 1200;
const FIELD_LIMIT = 120;

// The fields that say what a tool acted on, in the order a reader looks for them.
const SUBJECT_FIELDS = [
  "command",
  "file_path",
  "path",
  "pattern",
  "url",
  "query",
  "skill",
  "title",
  "message",
  "prompt",
];

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

function fieldText(value: unknown): string {
  if (typeof value === "string") {
    return value.replaceAll(/\s+/g, " ").trim();
  }
  return JSON.stringify(value) ?? "";
}

/**
 * A one-line account of a tool's input: its subject when it has one (the command, the
 * path), else its fields as `key: value`. Agents send `rawInput` as the tool's own
 * arguments, which is the only place an MCP call says what it was asked to do.
 */
export function summarizeInput(rawInput: unknown): string | null {
  if (rawInput === null || rawInput === undefined) {
    return null;
  }
  if (typeof rawInput !== "object" || Array.isArray(rawInput)) {
    return clip(fieldText(rawInput), INPUT_LIMIT) || null;
  }
  const input = rawInput as Record<string, unknown>;
  const subject = SUBJECT_FIELDS.find((key) => typeof input[key] === "string" && input[key]);
  if (subject) {
    return clip(fieldText(input[subject]), INPUT_LIMIT);
  }
  const fields = Object.entries(input)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${key}: ${clip(fieldText(value), FIELD_LIMIT)}`);
  return fields.length > 0 ? clip(fields.join("  "), INPUT_LIMIT) : null;
}

/** Strips the fence agents wrap tool output in, so the card shows the output itself. */
function unfence(text: string): string {
  const fenced = /^```[\w-]*\n([\s\S]*?)\n?```$/.exec(text.trim());
  return fenced ? fenced[1] : text.trim();
}

/** What a tool returned: the first text block of a `tool_call_update`'s content. */
export function summarizeResult(update: {
  content?: { type: string; content?: { type: string; text?: string } }[] | null;
}): string | null {
  for (const item of update.content ?? []) {
    if (item.type === "content" && item.content?.type === "text" && item.content.text) {
      return clip(unfence(item.content.text), RESULT_LIMIT) || null;
    }
  }
  return null;
}

/** The whole input, pretty-printed, for when the reader opens the call. */
export function detailInput(rawInput: unknown): string | null {
  if (rawInput === null || rawInput === undefined) {
    return null;
  }
  const text = typeof rawInput === "string" ? rawInput : JSON.stringify(rawInput, null, 2);
  return text && text !== "{}" ? clip(text, DETAIL_LIMIT) : null;
}

/** Cuts at a line boundary so the diff viewer never shows half a line. */
function clipLines(text: string): string {
  if (text.length <= DIFF_TEXT_LIMIT) {
    return text;
  }
  const end = text.lastIndexOf("\n", DIFF_TEXT_LIMIT);
  return text.slice(0, end === -1 ? DIFF_TEXT_LIMIT : end);
}

/** The file changes in a tool call's content (ACP `diff` blocks). */
export function extractDiffs(update: {
  content?: { type: string; path?: string; oldText?: string | null; newText?: string }[] | null;
}): ToolCallDiff[] | null {
  const diffs = (update.content ?? []).flatMap((item) =>
    item.type === "diff" && item.path && typeof item.newText === "string"
      ? [
          {
            newText: clipLines(item.newText),
            oldText: typeof item.oldText === "string" ? clipLines(item.oldText) : null,
            path: item.path,
          },
        ]
      : [],
  );
  return diffs.length > 0 ? diffs : null;
}
