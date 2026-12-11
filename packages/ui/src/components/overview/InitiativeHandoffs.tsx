import { useCallback, useEffect, useState } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { InitiativeActivity } from "../../types";

function HandoffRow({ entry }: { entry: InitiativeActivity }) {
  const recipientId = entry.recipient?.threadId;
  const openThread = useStore((s) => s.openThread);
  const canOpenRecipient = useStore(
    (s) =>
      s.activeThreadId !== recipientId && s.threads.some((thread) => thread.id === recipientId),
  );
  const viewRecipient = useCallback(() => {
    if (recipientId) openThread(recipientId);
  }, [openThread, recipientId]);
  const addNotification = useStore((s) => s.addNotification);
  const [acknowledging, setAcknowledging] = useState(false);
  const acknowledge = useCallback(async () => {
    setAcknowledging(true);
    try {
      await api.initiatives.acknowledgeHandoff(entry.coordinatorId, entry.id);
    } catch (error) {
      addNotification({ message: (error as Error).message, type: "error" });
      setAcknowledging(false);
    }
  }, [addNotification, entry.coordinatorId, entry.id]);
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 px-4 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-fg-muted">
          {entry.author} →{" "}
          {canOpenRecipient ? (
            <button type="button" className="text-accent hover:underline" onClick={viewRecipient}>
              {entry.recipient?.title}
            </button>
          ) : (
            entry.recipient?.title
          )}
        </p>
        <p className="mt-1 whitespace-pre-wrap wrap-break-word text-sm text-fg">{entry.body}</p>
      </div>
      <button
        type="button"
        className="btn-secondary"
        disabled={acknowledging}
        onClick={acknowledge}
      >
        Acknowledge
      </button>
    </li>
  );
}

export function InitiativeHandoffs({
  coordinatorId,
  recipientId,
}: {
  coordinatorId: string;
  recipientId?: string;
}) {
  const revision = useStore((s) => s.initiativeActivityVersions[coordinatorId]);
  const [entries, setEntries] = useState<InitiativeActivity[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void api.initiatives.handoffs(coordinatorId, recipientId).then(
      (result) => {
        if (current) {
          setEntries(result);
          setError("");
        }
      },
      (loadError: Error) => {
        if (current) setError(loadError.message);
      },
    );
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Activity updates invalidate the list.
  }, [coordinatorId, recipientId, revision]);

  if (entries.length === 0 && !error) return null;
  return (
    <section aria-label="Initiative handoffs" className="shrink-0 border-b border-line">
      <h2 className="section-label flex h-8 items-center px-4">Needs action</h2>
      {error ? (
        <p role="alert" className="px-4 pb-2 text-sm text-danger">
          {error}
        </p>
      ) : (
        <ul className="max-h-48 overflow-y-auto divide-y divide-line">
          {entries.map((entry) => (
            <HandoffRow key={entry.id} entry={entry} />
          ))}
        </ul>
      )}
    </section>
  );
}
