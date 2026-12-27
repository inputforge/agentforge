import { useEffect, useState } from "react";

import { api } from "../../lib/api";
import { isPageShortcut } from "../../lib/keyboard";
import { useStore } from "../../store";
import type { DecisionAnswer, InitiativeDecision } from "../../types";

export function DecisionCard({
  decision,
  threadId,
  inline = false,
  shortcuts = false,
}: {
  decision: InitiativeDecision;
  threadId: string;
  inline?: boolean;
  /** Number keys pick options; for the one decision a page puts first. */
  shortcuts?: boolean;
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

  const { options } = decision;
  const answerable = shortcuts && !queued && !sending;
  useEffect(() => {
    if (!answerable) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isPageShortcut(event)) return;
      const option = options[Number(event.key) - 1];
      if (option) {
        event.preventDefault();
        void answer({ optionId: option.id });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- answer reads only stable ids.
  }, [answerable, options]);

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
            // One stacked group, every option full width: labels and descriptions wrap instead
            // of leaving a ragged row of buttons sized to their text.
            <div className="divide-y divide-line overflow-hidden rounded border border-line bg-raised">
              {options.map((option, index) => (
                <button
                  key={option.id}
                  type="button"
                  className="flex w-full items-start gap-3 px-3 py-2 text-left transition-colors not-disabled:hover:bg-hover disabled:opacity-40"
                  onClick={() => void answer({ optionId: option.id })}
                >
                  {shortcuts && index < 9 && (
                    <kbd className="tag shrink-0 bg-hover font-sans text-fg-muted">{index + 1}</kbd>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block wrap-break-word text-fg-strong">{option.label}</span>
                    {option.description && (
                      <span className="block wrap-break-word text-fg-muted">
                        {option.description}
                      </span>
                    )}
                  </span>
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
