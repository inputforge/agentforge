import { ArrowUpRight, FileDiff, MessagesSquare } from "lucide-react";
import { useCallback } from "react";

import { useStore } from "../../store";
import type { Thread } from "../../types";

export function AssignmentReview({ worker, onDiscuss }: { worker: Thread; onDiscuss: () => void }) {
  const openThread = useStore((s) => s.openThread);
  const verifier = useStore((s) => {
    let latest: Thread | undefined;
    for (const thread of [...s.threads, ...s.archivedThreads]) {
      if (
        thread.verification?.workerId === worker.id &&
        (!latest || thread.createdAt > latest.createdAt)
      ) {
        latest = thread;
      }
    }
    return latest;
  });
  const verification = verifier?.verification;
  const openVerifier = useCallback(() => {
    if (verifier?.archivedAt === null) openThread(verifier.id);
  }, [openThread, verifier]);
  const assignment = worker.assignment;
  const live = worker.archivedAt === null;
  const openDiff = useCallback(() => openThread(worker.id, "diff"), [openThread, worker.id]);
  const openChat = useCallback(() => openThread(worker.id), [openThread, worker.id]);

  if (!assignment) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm leading-5 whitespace-pre-wrap wrap-break-word text-fg">
        {assignment.report?.summary ?? assignment.brief}
      </p>
      {verification && (
        <div className="flex flex-col gap-1 border-l border-line pl-3">
          <p className="text-xs text-fg-muted">
            Verification at <code>{verification.commit.slice(0, 12)}</code>
            {" · "}
            {verification.report?.outcome ?? (verifier?.status === "error" ? "error" : "pending")}
          </p>
          {verification.report && (
            <p className="whitespace-pre-wrap wrap-break-word text-sm text-fg">
              {verification.report.summary}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {live && (
          <button type="button" className="btn-secondary" onClick={openDiff}>
            <FileDiff size={16} /> Diff
          </button>
        )}
        {live && (
          <button type="button" className="btn-secondary" onClick={openChat}>
            <ArrowUpRight size={16} /> Worker chat
          </button>
        )}
        {verifier?.archivedAt === null && (
          <button type="button" className="btn-secondary" onClick={openVerifier}>
            <ArrowUpRight size={16} /> Verifier chat
          </button>
        )}
        <button
          type="button"
          className="btn-secondary"
          onClick={onDiscuss}
          title="Talk to the coordinator about this assignment"
        >
          <MessagesSquare size={16} /> Discuss
        </button>
      </div>
    </div>
  );
}
