import { useState } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { DecisionAnswer, InitiativeDecision } from "../../types";

export function DecisionCard({
  decision,
  threadId,
  inline = false,
}: {
  decision: InitiativeDecision;
  threadId: string;
  inline?: boolean;
}) {
  const queued = useStore(
    (s) => s.chats[threadId]?.queuedDecisionIds?.includes(decision.id) ?? false,
  );
  const [custom, setCustom] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  async function answer(input: DecisionAnswer) {
    if (sending || queued) return;
    setSending(true);
    setError("");
    try {
      await api.threads.answerDecision(threadId, decision.id, input);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      className={
        inline
          ? "space-y-2"
          : "max-h-52 shrink-0 space-y-2 overflow-y-auto border-b border-line bg-raised px-4 py-3"
      }
    >
      {!inline && <h2 className="section-label text-attention">Decision needed</h2>}
      <p className="whitespace-pre-wrap wrap-break-word text-fg-strong">{decision.question}</p>
      {queued ? (
        <p role="status" className="text-fg-muted">
          Answer queued
        </p>
      ) : (
        <fieldset className="min-w-0 space-y-2" disabled={sending}>
          {decision.options.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {decision.options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="btn-secondary h-auto min-h-6 max-w-full flex-col items-start gap-1 py-1 text-left wrap-break-word disabled:opacity-40"
                  onClick={() => void answer({ optionId: option.id })}
                >
                  <span>{option.label}</span>
                  {option.description && (
                    <span className="text-fg-faint">{option.description}</span>
                  )}
                </button>
              ))}
            </div>
          )}
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (custom.trim()) void answer({ text: custom });
            }}
          >
            <input
              className="field min-w-0 basis-32 flex-1"
              aria-label="Custom decision answer"
              placeholder="Write your own answer…"
              value={custom}
              maxLength={4000}
              onChange={(event) => setCustom(event.target.value)}
            />
            <button
              type="submit"
              className="btn-primary disabled:opacity-40"
              disabled={!custom.trim()}
            >
              {sending ? "Sending…" : "Send answer"}
            </button>
          </form>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
