import { MessageSquarePlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { DiffComment } from "../../types";
import { DiffView } from "./DiffView";

/** The thread's changes: a worktree's branch against its base, or a local thread's uncommitted work. */
export function ThreadDiffTab({ threadId }: { threadId: string }) {
  const diff = useStore((s) => s.diffs[threadId] ?? null);
  const setDiff = useStore((s) => s.setDiff);
  const addNotification = useStore((s) => s.addNotification);
  // Keyed by thread, so a fresh mount is always loading.
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [comments, setComments] = useState<DiffComment[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Initial fetch; live updates arrive as diff-updated events.
  useEffect(() => {
    if (!isLoading) return;
    const initial = useStore.getState().diffs[threadId];
    let cancelled = false;
    Promise.all([api.threads.getDiff(threadId), api.threads.listComments(threadId)])
      .then(([nextDiff, nextComments]) => {
        if (!cancelled) {
          // The checkout may have changed while the comments were loading.
          if (useStore.getState().diffs[threadId] === initial) setDiff(threadId, nextDiff);
          setComments(nextComments);
        }
      })
      .catch((failure: Error) => {
        if (!cancelled) setError(failure.message);
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [threadId, setDiff, isLoading]);

  const handleAddComment = useCallback(
    async (
      filePath: string,
      side: "additions" | "deletions",
      startLine: number,
      endLine: number,
      content: string,
    ) => {
      const comment = await api.threads.addComment(
        threadId,
        filePath,
        side,
        startLine,
        endLine,
        content,
      );
      setComments((prev) => [...prev, comment]);
    },
    [threadId],
  );

  const handleDeleteComment = useCallback(
    async (commentId: string) => {
      await api.threads.deleteComment(threadId, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    },
    [threadId],
  );

  const handleSubmitReview = useCallback(async () => {
    setIsSubmitting(true);
    try {
      await api.threads.submitReview(threadId);
      setComments([]);
      addNotification({ message: "Review sent to the agent.", type: "info" });
    } catch (failure) {
      addNotification({ message: (failure as Error).message, type: "error" });
    } finally {
      setIsSubmitting(false);
    }
  }, [threadId, addNotification]);

  const handleRetry = useCallback(() => {
    setError("");
    setIsLoading(true);
  }, []);
  if (error)
    return (
      <div role="alert" className="p-4 text-sm text-danger">
        <p className="break-words">Couldn’t load changes. {error}</p>
        <button type="button" className="btn-secondary mt-2" onClick={handleRetry}>
          Try again
        </button>
      </div>
    );
  return (
    <div className="flex flex-col h-full">
      {comments.length > 0 && (
        <div className="flex items-center justify-end h-10 px-3 border-b border-line bg-sidebar flex-shrink-0">
          <button
            className="btn-primary px-3 flex items-center gap-2"
            onClick={handleSubmitReview}
            disabled={isSubmitting}
            title="Send every comment to the agent"
          >
            <MessageSquarePlus size={16} />
            {isSubmitting ? "Sending…" : `Submit review (${comments.length})`}
          </button>
        </div>
      )}
      <div className="flex-1 min-h-0">
        <DiffView
          diff={diff}
          isLoading={isLoading}
          comments={comments}
          onAddComment={handleAddComment}
          onDeleteComment={handleDeleteComment}
        />
      </div>
    </div>
  );
}
