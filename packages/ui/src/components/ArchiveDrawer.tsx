import { Archive, ArchiveRestore, Trash2, X } from "lucide-react";
import { useCallback, useMemo, useState, type MouseEvent } from "react";

import { relativeTime } from "../lib/relativeTime";
import { useStore } from "../store";
import { ProjectTag } from "./projects/ProjectTag";
import { EmptyState } from "./ui/EmptyState";

export function ArchiveDrawer({ onClose }: { onClose: () => void }) {
  const allArchived = useStore((s) => s.archivedThreads);
  const selectedProjectId = useStore((s) => s.selectedProjectId);
  const unarchiveThread = useStore((s) => s.unarchiveThread);
  const deleteThread = useStore((s) => s.deleteThread);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const archived = useMemo(
    () =>
      selectedProjectId === null
        ? allArchived
        : allArchived.filter((t) => t.projectId === selectedProjectId),
    [allArchived, selectedProjectId],
  );
  const titleId = "archive-drawer-title";

  const handleRestore = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      const id = e.currentTarget.dataset.id;
      if (id) {
        void unarchiveThread(id);
      }
    },
    [unarchiveThread],
  );
  const handleDelete = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      const id = e.currentTarget.dataset.id;
      if (!id) {
        return;
      }
      if (confirmDelete !== id) {
        setConfirmDelete(id);
        return;
      }
      setConfirmDelete(null);
      void deleteThread(id);
    },
    [confirmDelete, deleteThread],
  );

  return (
    <>
      <div aria-hidden="true" className="fixed inset-0 bg-sidebar/70 z-40" onClick={onClose} />
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className="fixed right-0 top-0 bottom-0 w-100 z-50 flex flex-col bg-sidebar border-l border-line shadow-overlay"
        role="dialog"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-line flex-shrink-0">
          <div className="flex items-center gap-2">
            <Archive size={16} className="text-fg-muted" />
            <span className="text-base font-semibold text-fg-strong" id={titleId}>
              Archived threads
            </span>
            <span className="tag bg-hover text-fg-muted">{archived.length}</span>
          </div>
          <button
            aria-label="Close archive drawer"
            className="text-fg-faint hover:text-fg transition-colors"
            onClick={onClose}
            type="button"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
          {archived.length === 0 && (
            <EmptyState
              title="No archived threads"
              hint="Archiving a thread moves it out of the sidebar and keeps it here to restore."
            />
          )}
          {archived.map((thread) => (
            <div key={thread.id} className="card group px-3 py-3 flex flex-col gap-2">
              <p className="text-fg-strong text-sm font-medium">{thread.title}</p>
              <div className="flex items-center gap-2">
                <ProjectTag projectId={thread.projectId} />
                <span className="text-fg-faint text-xs">
                  {thread.mode === "worktree" ? thread.branch : "local"}
                </span>
                <span className="text-fg-faint text-xs">
                  {relativeTime(thread.archivedAt ?? thread.updatedAt)}
                </span>
                <div className="ml-auto flex items-center gap-2">
                  <button
                    className="text-fg-faint hover:text-success transition-colors flex items-center gap-1"
                    data-id={thread.id}
                    onClick={handleRestore}
                    title="Restore thread"
                    type="button"
                  >
                    <ArchiveRestore size={16} strokeWidth={1.5} />
                    <span className="text-xs">Restore</span>
                  </button>
                  <button
                    className="text-fg-faint hover:text-danger transition-colors flex items-center gap-1"
                    data-id={thread.id}
                    onClick={handleDelete}
                    title="Delete the thread and its worktree"
                    type="button"
                  >
                    <Trash2 size={16} strokeWidth={1.5} />
                    {confirmDelete === thread.id && (
                      <span className="text-xs text-danger">Delete?</span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
