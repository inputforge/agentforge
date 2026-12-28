import { clsx } from "clsx";
import {
  AlertTriangle,
  ArrowUpRight,
  ArrowDown,
  ChevronRight,
  Clock,
  MessagesSquare,
  Paperclip,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useConversationScroll } from "../../hooks/useConversationScroll";
import { buildTimeline, mergeTurns } from "../../lib/chatTimeline";
import type { AgentActivity, LocalTurn, Work } from "../../lib/chatTimeline";
import { CopyButton } from "../ui/CopyButton";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { IconButton } from "../layout/IconButton";
import { EmptyState } from "../ui/EmptyState";
import type { AcpMessage, PromptOrigin, Thread } from "../../types";
import { DecisionCard } from "./DecisionCard";
import { PlanCard } from "./PlanCard";
import { ThreadComposer } from "./ThreadComposer";
import { ToolCallGroup, ToolCallItem } from "./ToolCallItem";
import type { ComposerDraft } from "./ThreadComposer";
import { ResultArtifact } from "./ThreadOutputs";
import { MarkdownContent } from "../Markdown";
import { RelativeTime } from "../ui/RelativeTime";

interface ThreadChatProps {
  /** Inspect a child through its parent, including after its session is gone. */
  readOnlyFrom?: string;
  threadId: string;
  assignment?: Pick<Thread, "id" | "title">;
  /** False where the page answers the coordinator's decision itself (the work queue). */
  showDecision?: boolean;
  /** Keeps the conversation clear of the metadata panel floating at its right edge. */
  reserveAside?: boolean;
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

function TurnError({
  threadId,
  message,
  prompt,
}: {
  threadId: string;
  message: string;
  prompt?: LocalTurn;
}) {
  const hasDraft = useStore((s) => !!s.messageDrafts[threadId]);
  const setDraft = useStore((s) => s.setMessageDraft);
  const edit = useCallback(() => {
    if (prompt?.userText && !hasDraft)
      setDraft(threadId, { text: prompt.userText, attachments: [] });
  }, [hasDraft, prompt, setDraft, threadId]);
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded border border-danger/30 bg-danger-soft px-3 py-3"
    >
      <AlertTriangle size={16} className="mt-1 shrink-0 text-danger" />
      <div className="min-w-0">
        <pre className="break-words whitespace-pre-wrap font-mono text-xs leading-5 text-danger">
          {message}
        </pre>
        {prompt?.origin?.kind === "user" && prompt.userText && !hasDraft && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary" onClick={edit}>
              Edit message
            </button>
            {!!prompt.attachments?.length && (
              <span className="text-xs text-fg-muted">Reattach any files before sending.</span>
            )}
          </div>
        )}
      </div>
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
      : origin.kind === "agent" && origin.action === "result"
        ? `Subagent ${origin.outcome}`
        : "From";
  return (
    <div className={clsx("min-w-0 animate-fade-in overflow-hidden rounded", open && "bg-raised")}>
      <div className="flex h-7 items-center gap-2 pr-2 text-sm">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          title={open ? "Collapse the message" : "Expand the message"}
          className="group flex h-full min-w-0 flex-1 items-center gap-2 rounded px-1 text-left hover:bg-hover"
        >
          {queued ? (
            <Clock size={16} className="shrink-0 text-fg-faint" />
          ) : (
            <MessagesSquare size={16} className="shrink-0 text-fg-faint" />
          )}
          <span
            className={clsx(
              "min-w-0 truncate text-xs",
              origin.kind === "agent" && origin.action === "result" && origin.outcome === "failed"
                ? "text-danger"
                : "text-fg-muted",
            )}
          >
            {label}
          </span>
          <span className="min-w-0 max-w-1/3 truncate text-fg">
            {sender?.title ?? "AgentForge"}
          </span>
          {!open && <span className="min-w-0 flex-1 truncate text-fg-faint">{preview(text)}</span>}
          {origin.kind === "agent" && origin.action === "result" && origin.artifacts.length > 0 && (
            <span className="flex shrink-0 items-center gap-1 text-xs text-fg-muted">
              <Paperclip size={12} />
              {origin.artifacts.length}
            </span>
          )}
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
          {origin.kind === "agent" && origin.action === "result" && origin.artifacts.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {origin.artifacts.map((artifact) => (
                <ResultArtifact key={artifact.id} artifact={artifact} />
              ))}
            </div>
          )}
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
      <div className="max-w-4/5 rounded bg-fg/10 px-4 py-3">
        {text && <p className="text-base wrap-break-word whitespace-pre-wrap text-fg">{text}</p>}
        <Attachments names={attachments} />
      </div>
    </div>
  );
}

function AgentMessageBlock({ message, isFinal }: { message: AcpMessage; isFinal: boolean }) {
  return (
    <div className="min-w-0 animate-fade-in">
      <div className="wrap-anywhere [&>:first-child]:mt-0 [&>:last-child]:mb-0">
        <MarkdownContent text={message.text} />
      </div>
      {isFinal && (
        <div className="mt-2 -ml-1 flex items-center gap-2 text-xs text-fg-faint">
          <CopyButton label="Copy reply" text={message.text} />
          {message.completedAt !== undefined && <RelativeTime at={message.completedAt} />}
        </div>
      )}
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

function formatDuration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function Activity({ item, final }: { item: AgentActivity; final?: boolean }) {
  if (item.kind === "message")
    return <AgentMessageBlock message={item.message} isFinal={!!final} />;
  return (
    <div className="flex min-w-0 flex-col">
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

function CompletedWork({ work }: { work: Work }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  return (
    <div className="min-w-0 border-b border-line pb-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex h-7 items-center gap-1 rounded text-fg-muted hover:text-fg"
      >
        {work.durationMs >= 1000
          ? `Worked for ${formatDuration(work.durationMs)}`
          : `${work.count} tool calls`}
        <ChevronRight size={12} className={clsx(open && "rotate-90")} />
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-3">
          {work.items.map((item) => (
            <Activity key={item.seq} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

export function ThreadChat({
  threadId,
  assignment,
  showDecision = true,
  reserveAside,
  readOnlyFrom,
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

  const { viewport, footer, onScroll, away, jump } = useConversationScroll(
    acpState,
    localTurns.length,
  );

  const allMessages = useMemo<AcpMessage[]>(() => acpState?.messages ?? [], [acpState?.messages]);
  const toolCalls = useMemo(() => acpState?.toolCalls ?? [], [acpState?.toolCalls]);

  const serverTurns = acpState?.userMessages;
  const turns = useMemo(() => mergeTurns(serverTurns ?? [], localTurns), [serverTurns, localTurns]);

  const status = acpState?.status ?? "idle";
  const isRunning = status === "running";

  useEffect(() => {
    let cancelled = false;
    api.threads
      .getChat(threadId, readOnlyFrom)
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
  }, [threadId, readOnlyFrom, setChat, addNotification]);

  const hasCurrentTurnMessages = useMemo(() => {
    if (!isRunning || turns.length === 0) {
      return false;
    }
    const lastSeq = turns[turns.length - 1]?.seq;
    return lastSeq !== undefined && allMessages.some((m) => (m.seq ?? 0) > lastSeq);
  }, [isRunning, turns, allMessages]);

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
      jump();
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
    [threadId, assignment, isRunning, jump],
  );

  const handleStop = useCallback(() => api.threads.interrupt(threadId), [threadId]);
  const loadConfig = useCallback(() => api.threads.config(threadId), [threadId]);
  const pickAttachments = useCallback(() => api.attachments.pickForThread(threadId), [threadId]);

  const timeline = useMemo(
    () => buildTimeline(allMessages, toolCalls, turns),
    [allMessages, toolCalls, turns],
  );

  // Prompts the backend has not placed yet (optimistic UI).
  const pendingTurns = useMemo(() => turns.filter((turn) => turn.seq === undefined), [turns]);

  const composer = (
    <ThreadComposer
      floating
      label="Message"
      draftKey={threadId}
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
    <div
      className={clsx(
        "chat-frame flex min-h-0 w-full min-w-0 flex-1 flex-col h-full",
        reserveAside && "chat-with-metadata",
      )}
    >
      {showDecision && initiative?.decision && (
        <DecisionCard
          key={initiative.decision.id}
          decision={initiative.decision}
          threadId={threadId}
        />
      )}
      <div className="relative min-h-0 flex-1">
        <div
          ref={viewport}
          onScroll={onScroll}
          aria-label="Conversation"
          role="region"
          className="flex h-full min-h-0 flex-col overflow-y-auto bg-canvas"
        >
          <div className="chat-measure flex shrink-0 flex-col gap-4 pt-4 pb-6">
            {timeline.length > 0 || pendingTurns.length > 0 ? (
              <div className="flex min-w-0 flex-col gap-5">
                {timeline.map((item, index) => {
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
                    case "work":
                      return <CompletedWork key={`work-${item.seq}`} work={item} />;
                    case "message":
                    case "toolCalls": {
                      const next = timeline[index + 1];
                      return (
                        <Activity
                          key={`${item.kind}-${item.seq}`}
                          item={item}
                          final={next?.kind === "user" || (!next && !isRunning)}
                        />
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
              acpState && (
                <EmptyState
                  title={isRunning ? "Agent is starting…" : "No messages"}
                  hint={
                    isRunning || readOnlyFrom ? undefined : "Send the agent its first task below."
                  }
                />
              )
            )}

            {!readOnlyFrom && acpState?.plan && (
              <PlanCard threadId={threadId} plan={acpState.plan} />
            )}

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
              <TurnError
                threadId={threadId}
                message={acpState.lastError}
                prompt={readOnlyFrom || assignment ? undefined : serverTurns?.at(-1)}
              />
            )}
          </div>
          {/* Sticky rather than absolute: the conversation scrolls beneath it, and its end still clears it. */}
          <div
            ref={footer}
            className="chat-measure pointer-events-none sticky bottom-0 mt-auto shrink-0 pb-4"
          >
            {away && (
              <div className="absolute inset-x-0 bottom-full flex justify-center pb-3">
                <button
                  type="button"
                  aria-label="Jump to latest message"
                  title="Jump to latest message"
                  className="pointer-events-auto flex size-8 items-center justify-center rounded border border-line-strong bg-overlay text-fg-muted shadow-overlay hover:text-fg"
                  onClick={jump}
                >
                  <ArrowDown size={16} />
                </button>
              </div>
            )}
            {!readOnlyFrom && (
              <div className="glass pointer-events-auto transition-colors focus-within:border-line-strong">
                {composer}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
