import { clsx } from "clsx";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronRight,
  Clock,
  MessagesSquare,
  Paperclip,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import { IconButton } from "../layout/IconButton";
import { EmptyState } from "../ui/EmptyState";
import type { AcpMessage, AcpToolCall, PromptOrigin, Thread } from "../../types";
import { DecisionCard } from "./DecisionCard";
import { PlanCard } from "./PlanCard";
import { ThreadComposer } from "./ThreadComposer";
import { ToolCallGroup, ToolCallItem } from "./ToolCallItem";
import type { ComposerDraft } from "./ThreadComposer";
import { MarkdownContent } from "../Markdown";

interface ThreadChatProps {
  threadId: string;
  assignment?: Pick<Thread, "id" | "title">;
  /** False where the page answers the coordinator's decision itself (the work queue). */
  showDecision?: boolean;
  /** The composer floats as a glass bar the conversation scrolls beneath. */
  floating?: boolean;
}

interface LocalTurn {
  id: string;
  userText: string;
  origin?: PromptOrigin;
  /** Set once the backend has placed the prompt on the timeline. */
  seq?: number;
  clientId?: string;
  attachments?: string[];
}

function mergeTurns(serverTurns: LocalTurn[], localTurns: LocalTurn[]): LocalTurn[] {
  const serverIds = new Set(serverTurns.map((t) => t.id));
  const confirmedClientIds = new Set(serverTurns.flatMap((t) => (t.clientId ? [t.clientId] : [])));
  return [
    ...serverTurns.map((st) => {
      const lt = localTurns.find(
        (t) => t.id === st.id || (st.clientId && t.clientId === st.clientId),
      );
      return lt ? { ...lt, ...st } : st;
    }),
    ...localTurns.filter(
      (t) => !serverIds.has(t.id) && !(t.clientId && confirmedClientIds.has(t.clientId)),
    ),
  ];
}

function Attachments({ names }: { names?: string[] }) {
  if (!names?.length) {
    return null;
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-fg-muted">
      <Paperclip size={16} />
      <span className="break-all">{names.join(", ")}</span>
    </div>
  );
}

/** The first line of a message, as plain text, for a collapsed row. */
function preview(text: string): string {
  return text
    .replace(/[#*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A prompt from another thread or AgentForge, collapsed to one line naming the sender.
 */
function AttributedPrompt({
  origin,
  text,
  queued,
}: {
  origin: Exclude<PromptOrigin, { kind: "user" }>;
  text: string;
  queued?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const openThread = useStore((s) => s.openThread);
  const sender = origin.kind === "agent" ? origin.sender : undefined;
  const senderId = sender?.id;
  const known = useStore((s) => !!senderId && s.threads.some((thread) => thread.id === senderId));
  const openSender = useCallback(() => {
    if (senderId) openThread(senderId);
  }, [openThread, senderId]);
  const label = queued
    ? "Queued"
    : origin.kind === "agent" && origin.action === "delegation"
      ? "Started by"
      : "From";
  return (
    <div className="animate-fade-in overflow-hidden rounded border border-line bg-raised">
      <div className="flex h-7 items-center gap-2 pr-2 text-sm">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          title={open ? "Collapse the message" : "Expand the message"}
          className="group flex h-full min-w-0 flex-1 items-center gap-2 pl-2 text-left hover:bg-hover"
        >
          {queued ? (
            <Clock size={16} className="shrink-0 text-fg-faint" />
          ) : (
            <MessagesSquare size={16} className="shrink-0 text-fg-faint" />
          )}
          <span className="shrink-0 text-xs text-fg-faint">{label}</span>
          <span className="shrink-0 truncate text-fg max-w-1/3">
            {sender?.title ?? "AgentForge"}
          </span>
          {!open && <span className="min-w-0 flex-1 truncate text-fg-faint">{preview(text)}</span>}
          <ChevronRight
            size={16}
            className={`ml-auto shrink-0 text-fg-faint group-hover:text-fg ${open ? "rotate-90" : ""}`}
          />
        </button>
        {known && <IconButton icon={ArrowUpRight} label="Open this thread" onClick={openSender} />}
      </div>
      {open && (
        <div className="border-t border-line px-3 py-2">
          <MarkdownContent text={text} />
        </div>
      )}
    </div>
  );
}

function QueuedPrompt({ text, origin }: { text: string; origin: PromptOrigin }) {
  if (origin.kind !== "user") {
    return <AttributedPrompt origin={origin} text={text} queued />;
  }
  return (
    <div className="flex items-start gap-2 rounded border border-dashed border-line-strong px-3 py-2 text-base text-fg-muted">
      <Clock size={16} className="mt-1 shrink-0" />
      <span className="line-clamp-3 whitespace-pre-wrap">{text}</span>
    </div>
  );
}

function PromptMessage({
  text,
  attachments,
  origin,
}: {
  text: string;
  attachments?: string[];
  origin?: PromptOrigin;
}) {
  if (origin && origin.kind !== "user") {
    return <AttributedPrompt origin={origin} text={text} />;
  }
  return (
    <div className="flex justify-end animate-fade-in">
      <div className="max-w-4/5 rounded border border-line bg-raised px-4 py-3">
        {text && <p className="text-base wrap-break-word whitespace-pre-wrap text-fg">{text}</p>}
        <Attachments names={attachments} />
      </div>
    </div>
  );
}

function AgentMessageBlock({ message, isFinal }: { message: AcpMessage; isFinal: boolean }) {
  return (
    <div className={`animate-fade-in ${isFinal ? "" : "border-l border-line pl-3 opacity-70"}`}>
      <MarkdownContent text={message.text} />
    </div>
  );
}

function ThinkingIndicator({ hasMessages }: { hasMessages: boolean }) {
  return (
    <div className="flex h-6 items-center gap-2 text-sm text-fg-faint animate-fade-in">
      <span className="flex items-center gap-1" aria-hidden="true">
        <span className="thinking-dot [animation-delay:0s]" />
        <span className="thinking-dot [animation-delay:0.2s]" />
        <span className="thinking-dot [animation-delay:0.4s]" />
      </span>
      <span role="status">{hasMessages ? "Working…" : "Thinking…"}</span>
    </div>
  );
}

type TimelineItem =
  | { kind: "user"; seq: number; turn: LocalTurn }
  | { kind: "message"; seq: number; message: AcpMessage }
  /** A run of tool calls between messages; each group is consecutive calls to one tool. */
  | { kind: "toolCalls"; seq: number; groups: AcpToolCall[][] };

/**
 * Prompts, replies and tool calls in the order they happened. Tool calls between two
 * messages form one block, and consecutive calls to the same tool fold into one line, so
 * seventeen `create_task` calls read as "Create task ×17".
 */
function buildTimeline(
  messages: AcpMessage[],
  toolCalls: AcpToolCall[],
  turns: LocalTurn[],
): TimelineItem[] {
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
      if (last[0].title === call.title) {
        last.push(call);
      } else {
        previous.groups.push([call]);
      }
    } else {
      folded.push(item);
    }
  }
  return folded;
}

// ── Main Component ────────────────────────────────────────────────────────────

export function ThreadChat({
  threadId,
  assignment,
  showDecision = true,
  floating,
}: ThreadChatProps) {
  const acpState = useStore((s) => s.chats[threadId] ?? null);
  const initiative = useStore(
    (s) => s.threads.find((thread) => thread.id === threadId)?.initiative,
  );
  const agentType = useStore(
    (s) =>
      (s.systemThread?.id === threadId
        ? s.systemThread
        : s.threads.find((thread) => thread.id === threadId)
      )?.agentType ?? "claude-code",
  );
  const addNotification = useStore((s) => s.addNotification);
  const setChat = useStore((s) => s.setChat);

  // Optimistic turns, shown until the server's userMessages confirm them.
  const [localTurns, setTurns] = useState<LocalTurn[]>([]);

  const scrollRef = useRef<HTMLDivElement>(null);

  const allMessages = useMemo<AcpMessage[]>(() => acpState?.messages ?? [], [acpState?.messages]);
  const toolCalls = useMemo(() => acpState?.toolCalls ?? [], [acpState?.toolCalls]);

  const serverTurns = acpState?.userMessages;
  const turns = useMemo(() => mergeTurns(serverTurns ?? [], localTurns), [serverTurns, localTurns]);

  const status = acpState?.status ?? "idle";
  const isRunning = status === "running";

  useEffect(() => {
    let cancelled = false;
    api.threads
      .getChat(threadId)
      .then((state) => {
        if (cancelled) {
          return;
        }
        setChat(threadId, state);
      })
      .catch((error: Error) => addNotification({ message: error.message, type: "error" }));
    return () => {
      cancelled = true;
    };
  }, [threadId, setChat, addNotification]);

  const hasCurrentTurnMessages = useMemo(() => {
    if (!isRunning || turns.length === 0) {
      return false;
    }
    const lastSeq = turns[turns.length - 1]?.seq;
    return lastSeq !== undefined && allMessages.some((m) => (m.seq ?? 0) > lastSeq);
  }, [isRunning, turns, allMessages]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [allMessages, isRunning, toolCalls.length]);

  const handleSend = useCallback(
    async ({ text, attachments, config }: ComposerDraft) => {
      const message = assignment
        ? [
            `Regarding assignment ${JSON.stringify(assignment.title)} (thread ID ${assignment.id}).`,
            text,
          ]
            .filter(Boolean)
            .join("\n\n")
        : text;
      const clientId = crypto.randomUUID();
      if (!isRunning) {
        setTurns((prev) => [
          ...prev,
          {
            attachments: attachments.map(({ name }) => name),
            clientId,
            id: clientId,
            userText: message,
          },
        ]);
      }
      try {
        await api.threads.send(threadId, message, clientId, {
          attachments,
          config,
          delivery: isRunning ? "steer" : "queue",
        });
      } catch (error) {
        setTurns((prev) => prev.filter((t) => t.clientId !== clientId));
        throw error;
      }
    },
    [threadId, assignment, isRunning],
  );

  const handleStop = useCallback(() => api.threads.interrupt(threadId), [threadId]);
  const loadConfig = useCallback(() => api.threads.config(threadId), [threadId]);
  const pickAttachments = useCallback(() => api.attachments.pickForThread(threadId), [threadId]);

  const lastMessageId =
    allMessages.length > 0 ? allMessages[allMessages.length - 1]?.id : undefined;

  const timeline = useMemo(
    () => buildTimeline(allMessages, toolCalls, turns),
    [allMessages, toolCalls, turns],
  );

  // Prompts the backend has not placed yet (optimistic UI).
  const pendingTurns = useMemo(() => turns.filter((turn) => turn.seq === undefined), [turns]);

  const composer = (
    <ThreadComposer
      floating={floating}
      label="Message"
      placeholder={
        isRunning
          ? acpState?.steerable
            ? "Steer the running turn…"
            : "Queue a message for when this turn ends…"
          : assignment
            ? "Message the coordinator about this assignment…"
            : initiative
              ? "Ask for progress, change scope, or review work…"
              : "Message the agent…"
      }
      agentType={agentType}
      configSource={threadId}
      pickAttachments={pickAttachments}
      config={acpState?.config}
      preferredConfig={acpState?.preferredConfig}
      loadConfig={loadConfig}
      onSend={handleSend}
      onStop={isRunning ? handleStop : undefined}
      steers={!!acpState?.steerable}
    />
  );

  return (
    <div className="flex flex-col flex-1 w-full h-full">
      {showDecision && initiative?.decision && (
        <DecisionCard
          key={initiative.decision.id}
          decision={initiative.decision}
          threadId={threadId}
        />
      )}
      {/* Scrollable area */}
      <div
        ref={scrollRef}
        className={clsx("flex-1 min-h-0 overflow-y-auto bg-canvas", floating && "flex flex-col")}
      >
        <div className="mx-auto flex w-full max-w-180 flex-col gap-4 px-4 pt-6 pb-4">
          {timeline.length > 0 || pendingTurns.length > 0 ? (
            <div className="flex flex-col gap-4">
              {timeline.map((item) => {
                switch (item.kind) {
                  case "user": {
                    return (
                      <PromptMessage
                        key={`user-${item.turn.id}`}
                        text={item.turn.userText}
                        attachments={item.turn.attachments}
                        origin={item.turn.origin}
                      />
                    );
                  }
                  case "message": {
                    return (
                      <AgentMessageBlock
                        key={`message-${item.message.id}`}
                        message={item.message}
                        isFinal={item.message.id === lastMessageId && !isRunning}
                      />
                    );
                  }
                  case "toolCalls": {
                    return (
                      <div key={`tools-${item.groups[0][0].id}`} className="flex flex-col">
                        {item.groups.map((calls) =>
                          calls.length === 1 ? (
                            <ToolCallItem key={calls[0].id} call={calls[0]} />
                          ) : (
                            <ToolCallGroup key={calls[0].id} calls={calls} />
                          ),
                        )}
                      </div>
                    );
                  }
                }
              })}
              {pendingTurns.map((turn) => (
                <PromptMessage
                  key={turn.id}
                  text={turn.userText}
                  attachments={turn.attachments}
                  origin={turn.origin}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              title={isRunning ? "Agent is starting…" : "No messages"}
              hint={isRunning ? undefined : "Send the agent its first task below."}
            />
          )}

          {acpState?.plan && <PlanCard threadId={threadId} plan={acpState.plan} />}

          {/* Thinking indicator */}
          {isRunning && <ThinkingIndicator hasMessages={hasCurrentTurnMessages} />}

          {(acpState?.queued.length ?? 0) > 0 && (
            <div className="flex flex-col gap-2">
              {acpState!.queued.map(({ text, origin }, i) => (
                <QueuedPrompt key={`${i}:${text}`} text={text} origin={origin} />
              ))}
            </div>
          )}

          {/* Error */}
          {acpState?.lastError && (
            <div className="flex items-start gap-2 rounded border border-danger/30 bg-danger-soft px-3 py-3">
              <AlertTriangle size={16} className="text-danger flex-shrink-0 mt-1" />
              <pre className="font-mono text-xs text-danger whitespace-pre-wrap leading-5">
                {acpState.lastError}
              </pre>
            </div>
          )}
        </div>
        {/* Sticky rather than absolute: the conversation scrolls beneath it, and its end still clears it. */}
        {floating && (
          <div className="sticky bottom-0 mt-auto px-4 pb-4">
            <div className="glass mx-auto max-w-180 transition-colors focus-within:border-accent">
              {composer}
            </div>
          </div>
        )}
      </div>

      {!floating && (
        <div className="mx-auto w-full max-w-180 shrink-0 bg-canvas px-4 pb-4">{composer}</div>
      )}
    </div>
  );
}
