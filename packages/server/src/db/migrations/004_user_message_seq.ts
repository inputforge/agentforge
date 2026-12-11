import type { Migration } from "../migrator.ts";

interface Positioned {
  seq?: number;
}

interface LegacyChat {
  messages?: Positioned[];
  toolCalls?: Positioned[];
  userMessages?: (Positioned & { agentStartIndex?: number })[];
}

/**
 * A prompt used to be placed by `agentStartIndex`, an index into the agent's text
 * messages, so the tool calls that came before its first reply drew above it. Prompts now
 * share the `seq` timeline. Each legacy prompt goes right after the last message of the
 * turn before it, and the whole timeline is renumbered so every `seq` stays an integer.
 */
export function sequenceChat(chat: LegacyChat): LegacyChat {
  const messages = chat.messages ?? [];
  const toolCalls = chat.toolCalls ?? [];
  const users = chat.userMessages ?? [];
  const agent = [
    ...messages.map((item, i) => ({ item, key: item.seq ?? i * 2 })),
    ...toolCalls.map((item, i) => ({ item, key: item.seq ?? messages.length * 2 + i * 2 + 1 })),
  ];
  const timeline: { item: Positioned; key: number }[] = [
    ...agent,
    ...users.map((item, i) => {
      const start = item.agentStartIndex ?? 0;
      const previous = start > 0 ? agent[start - 1]?.key : undefined;
      // A fraction below 1 keeps the prompt after `previous` and before the next item.
      return { item, key: (previous ?? -1) + 0.5 + i / (users.length + 1) / 2 };
    }),
  ].toSorted((a, b) => a.key - b.key);
  for (const [i, { item }] of timeline.entries()) {
    item.seq = i + 1;
  }
  for (const user of users) {
    delete user.agentStartIndex;
  }
  return chat;
}

export default {
  name: "004_user_message_seq",
  up(db) {
    const rows = db.query<{ id: string; chat_state: string }>(
      "SELECT id, chat_state FROM threads WHERE chat_state IS NOT NULL",
    );
    for (const row of rows) {
      const chat = sequenceChat(JSON.parse(row.chat_state) as LegacyChat);
      db.run("UPDATE threads SET chat_state = ? WHERE id = ?", JSON.stringify(chat), row.id);
    }
  },
} satisfies Migration;
