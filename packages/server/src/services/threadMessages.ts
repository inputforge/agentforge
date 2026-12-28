import type {
  DecisionResponseMetadata,
  PromptOrigin,
  ThreadChatState,
} from "@agentforge/common/types";

/** Long replies keep their end: that is where agents put the conclusion. */
const REPLY_LIMIT = 4000;

export function decisionResponsePrompt(answer: string, metadata: DecisionResponseMetadata): string {
  return `[AgentForge initiative decision response]\n${JSON.stringify(metadata)}\n\n${answer}`;
}

/** Add attribution for the receiver at the ACP boundary. */
export function promptForAgent(body: string, origin: PromptOrigin): string {
  if (origin.kind !== "agent") return body;

  const { action, sender } = origin;
  if (action === "result") {
    return `[AgentForge delegation ${origin.outcome} from ${JSON.stringify(sender.title)} (threadId: ${sender.id})]\n\n${body}\n\nArtifacts: ${JSON.stringify(origin.artifacts)}\nUse read_thread for details.`;
  }
  const heading = action === "delegation" ? "Started by" : "Message from";
  const reply =
    action === "delegation"
      ? `${origin.lifetime === "disposable" ? "You are a one-shot subagent sharing your parent's checkout. " : ""}Return your result in chat. Use publish_artifact for finished files and create_doc for shared Markdown when available. AgentForge automatically sends your result to threadId ${sender.id}.`
      : `If a reply is needed, use send_message to threadId ${sender.id}.`;
  return `[${heading} AgentForge thread ${JSON.stringify(sender.title)} (threadId: ${sender.id})]\n\n${body}\n\n${reply}`;
}

function clipTail(text: string): string {
  return text.length <= REPLY_LIMIT ? text : `…${text.slice(text.length - REPLY_LIMIT)}`;
}

export interface TranscriptTurn {
  prompt: string;
  origin?: PromptOrigin;
  reply: string;
}

/** The last `limit` prompt/reply pairs, oldest first. */
export function recentTurns(state: ThreadChatState, limit: number): TranscriptTurn[] {
  const users = state.userMessages;
  const turns: TranscriptTurn[] = [];
  for (let i = Math.max(0, users.length - limit); i < users.length; i += 1) {
    const start = users[i].seq;
    const end = users[i + 1]?.seq ?? Number.POSITIVE_INFINITY;
    const reply = state.messages
      .filter((m) => (m.seq ?? 0) > start && (m.seq ?? 0) < end)
      .map((m) => m.text)
      .join("\n\n")
      .trim();
    const { origin, userText } = users[i];
    turns.push({ prompt: clipTail(userText), ...(origin && { origin }), reply: clipTail(reply) });
  }
  return turns;
}

/** What the agent said in its latest turn, or null before it has said anything. */
export function lastReply(state: ThreadChatState): string | null {
  return recentTurns(state, 1)[0]?.reply || null;
}
