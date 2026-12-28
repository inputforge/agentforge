import type { AcpMessage, AcpToolCall, PromptOrigin } from "../types";

export interface LocalTurn {
  id: string;
  userText: string;
  origin?: PromptOrigin;
  /** Set once the backend has placed the prompt on the timeline. */
  seq?: number;
  clientId?: string;
  attachments?: string[];
}

export function mergeTurns(serverTurns: LocalTurn[], localTurns: LocalTurn[]): LocalTurn[] {
  if (!localTurns.length) return serverTurns;
  const localById = new Map(localTurns.map((turn) => [turn.id, turn]));
  const serverIds = new Set(serverTurns.map((t) => t.id));
  const confirmedClientIds = new Set(serverTurns.flatMap((t) => (t.clientId ? [t.clientId] : [])));
  return [
    ...serverTurns.map((st) => {
      const lt = localById.get(st.id) ?? (st.clientId && localById.get(st.clientId));
      return lt ? { ...lt, ...st } : st;
    }),
    ...localTurns.filter(
      (t) => !serverIds.has(t.id) && !(t.clientId && confirmedClientIds.has(t.clientId)),
    ),
  ];
}

export type AgentActivity =
  | { kind: "message"; seq: number; message: AcpMessage }
  /** A run of tool calls between messages; each group is consecutive calls to one tool. */
  | { kind: "toolCalls"; seq: number; groups: AcpToolCall[][] };

type TimelineItem = { kind: "user"; seq: number; turn: LocalTurn } | AgentActivity;

export type Work = {
  kind: "work";
  seq: number;
  items: AgentActivity[];
  count: number;
  durationMs: number;
};

/** Fold only completed work leading to an actual final reply. A prompt (including
 * a subagent result) always starts a new group. Failures and live tools stay visible. */
function summarizeWork(items: TimelineItem[]): (TimelineItem | Work)[] {
  const result: (TimelineItem | Work)[] = [];
  let activity: AgentActivity[] = [];
  for (const item of items) {
    if (item.kind === "user") {
      result.push(...activity, item);
      activity = [];
    } else if (item.kind === "message" && item.message.durationMs !== undefined) {
      const calls = activity.flatMap((entry) =>
        entry.kind === "toolCalls" ? entry.groups.flat() : [],
      );
      if (calls.length > 1 && calls.every((call) => call.status === "completed")) {
        result.push({
          kind: "work",
          items: activity,
          seq: activity[0].seq,
          count: calls.length,
          durationMs: item.message.durationMs,
        });
      } else result.push(...activity);
      result.push(item);
      activity = [];
    } else activity.push(item);
  }
  return [...result, ...activity];
}

/**
 * Prompts, replies and tool calls in the order they happened. Tool calls between two
 * messages form one block, and consecutive calls to the same tool fold into one line, so
 * seventeen `create_task` calls read as "Create task ×17".
 */
export function buildTimeline(
  messages: AcpMessage[],
  toolCalls: AcpToolCall[],
  turns: LocalTurn[],
): (TimelineItem | Work)[] {
  const items: TimelineItem[] = [
    ...turns.flatMap((turn) =>
      turn.seq === undefined ? [] : [{ kind: "user" as const, seq: turn.seq, turn }],
    ),
    ...messages.map((message, i) => ({
      kind: "message" as const,
      message,
      seq: message.seq ?? i * 2,
    })),
    ...toolCalls.map((call, i) => ({
      groups: [[call]],
      kind: "toolCalls" as const,
      seq: call.seq ?? messages.length * 2 + i * 2 + 1,
    })),
  ].toSorted((a, b) => a.seq - b.seq);

  const folded: TimelineItem[] = [];
  for (const item of items) {
    const previous = folded[folded.length - 1];
    if (item.kind === "toolCalls" && previous?.kind === "toolCalls") {
      const [call] = item.groups[0];
      const last = previous.groups[previous.groups.length - 1];
      if (
        last[0].title === call.title &&
        last[0].status === "completed" &&
        call.status === "completed"
      ) {
        last.push(call);
      } else {
        previous.groups.push([call]);
      }
    } else {
      folded.push(item);
    }
  }
  return summarizeWork(folded);
}
