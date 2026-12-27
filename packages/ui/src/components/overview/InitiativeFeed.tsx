import { useCallback, useEffect, useState } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { InitiativeActivity, InitiativeActivityPage, ProjectThread } from "../../types";

const LABELS: Record<InitiativeActivity["kind"], string> = {
  assignment: "Assignment",
  blocked: "Blocked",
  ready: "Ready for review",
  "report-cleared": "Report cleared",
  "research-started": "Research started",
  "research-finding": "Research finding",
  "decision-requested": "Decision requested",
  "decision-answered": "Decision answered",
  "decision-withdrawn": "Decision withdrawn",
  "review-result": "Review result",
  "verification-started": "Verification started",
  "verification-passed": "Verification passed",
  "verification-failed": "Verification failed",
  "verification-blocked": "Verification blocked",
  update: "Update",
};

function ActivityRow({ entry, projectId }: { entry: InitiativeActivity; projectId: string }) {
  const threadId = entry.threadId;
  const docId = entry.docId;
  const canOpenThread = useStore((s) => s.threads.some((thread) => thread.id === threadId));
  const openThread = useStore((s) => s.openThread);
  const openDoc = useStore((s) => s.openDoc);
  const viewThread = useCallback(() => {
    if (threadId) openThread(threadId);
  }, [openThread, threadId]);
  const viewDoc = useCallback(() => {
    if (docId) openDoc(projectId, docId);
  }, [docId, openDoc, projectId]);
  const time = new Date(entry.createdAt);
  return (
    <li className="border-b border-line px-4 py-2 last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-fg-muted">
        <span className="font-medium text-fg-strong">{LABELS[entry.kind]}</span>
        <span className="wrap-break-word">{entry.author}</span>
        {entry.recipient && (
          <span className="wrap-break-word">
            To {entry.recipient.title} ·{" "}
            {entry.recipient.acknowledgedAt ? "Acknowledged" : "Needs action"}
          </span>
        )}
        <time className="ml-auto text-fg-faint" dateTime={time.toISOString()}>
          {time.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
        </time>
      </div>
      <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap wrap-break-word text-sm text-fg">
        {entry.body}
      </p>
      {(entry.taskTitle || (threadId && threadId !== entry.coordinatorId) || docId) && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-fg-muted">
          {entry.taskTitle && <span>{entry.taskTitle}</span>}
          {threadId &&
            threadId !== entry.coordinatorId &&
            (canOpenThread ? (
              <button type="button" className="text-accent hover:underline" onClick={viewThread}>
                {entry.threadTitle}
              </button>
            ) : (
              <span>{entry.threadTitle}</span>
            ))}
          {docId && (
            <button type="button" className="text-accent hover:underline" onClick={viewDoc}>
              {entry.docTitle}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function InitiativeFeed({ coordinator }: { coordinator: ProjectThread }) {
  const revision = useStore((s) => s.initiativeActivityVersions[coordinator.id]);
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1);

  const [page, setPage] = useState<InitiativeActivityPage>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const retryLoad = useCallback(() => setRetry((value) => value + 1), []);

  useEffect(() => {
    let current = true;
    void api.initiatives.activity(coordinator.id, before).then(
      (result) => {
        if (!current) return;
        setPage(result);
        setError("");
      },
      (loadError: Error) => {
        if (current) setError(loadError.message);
      },
    );
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Live updates and retries invalidate this page.
  }, [before, coordinator.id, revision, retry]);

  const navigate = useCallback((next: number[]) => {
    setPage(undefined);
    setError("");
    setCursors(next);
  }, []);
  const nextBefore = page?.nextBefore;
  const showNewer = useCallback(() => navigate(cursors.slice(0, -1)), [cursors, navigate]);
  const showOlder = useCallback(() => {
    if (nextBefore !== undefined) navigate([...cursors, nextBefore]);
  }, [cursors, navigate, nextBefore]);
  if (page?.entries.length === 0 && cursors.length === 0 && !error) return null;
  return (
    <section aria-label="Initiative activity">
      <h2 className="section-label flex h-8 items-center px-4">Activity</h2>
      {error ? (
        <div className="flex flex-wrap items-center gap-2 px-4 text-sm">
          <p role="alert" className="text-danger">
            {error}
          </p>
          <button type="button" className="btn-ghost" onClick={retryLoad}>
            Retry
          </button>
        </div>
      ) : page?.entries.length ? (
        <ol>
          {page.entries.map((entry) => (
            <ActivityRow key={entry.id} entry={entry} projectId={coordinator.projectId} />
          ))}
        </ol>
      ) : (
        <p className="px-4 py-2 text-sm text-fg-muted">
          {page ? "No activity yet." : "Loading activity…"}
        </p>
      )}
      {(cursors.length > 0 || nextBefore !== undefined) && (
        <div className="flex gap-2 px-4 py-1">
          {cursors.length > 0 && (
            <button type="button" className="btn-ghost" onClick={showNewer}>
              Newer
            </button>
          )}
          {nextBefore !== undefined && (
            <button type="button" className="btn-ghost" onClick={showOlder}>
              Older
            </button>
          )}
        </div>
      )}
    </section>
  );
}
