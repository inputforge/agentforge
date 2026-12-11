import { ChevronDown, ChevronRight, ClipboardList, GitBranch, Hammer } from "lucide-react";
import { useCallback, useState } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import { MarkdownContent } from "../Markdown";

const BUILD_PROMPT = "The plan is approved. Implement it now.";

/**
 * The plan a plan-mode thread offered. Building from it leaves plan mode, optionally moving
 * the thread into its own worktree first so the build is isolated from the user's checkout.
 */
export function PlanCard({ threadId, plan }: { threadId: string; plan: string }) {
  const thread = useStore((s) => s.threads.find((t) => t.id === threadId));
  const addNotification = useStore((s) => s.addNotification);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);

  const toggle = useCallback(() => setOpen((v) => !v), []);

  const build = useCallback(
    async (inWorktree: boolean) => {
      setBusy(true);
      try {
        if (inWorktree) {
          await api.threads.moveToWorktree(threadId);
        }
        await api.threads.exitPlanMode(threadId);
        await api.threads.send(threadId, BUILD_PROMPT);
      } catch (error) {
        addNotification({ message: (error as Error).message, type: "error" });
      } finally {
        setBusy(false);
      }
    },
    [threadId, addNotification],
  );
  const buildHere = useCallback(() => build(false), [build]);
  const buildInWorktree = useCallback(() => build(true), [build]);

  return (
    <div className="rounded border border-line bg-raised">
      <button className="w-full flex items-center gap-2 px-3 py-2 text-left" onClick={toggle}>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <ClipboardList size={16} className="text-accent" />
        <span className="text-sm font-medium text-fg-strong">Plan</span>
        <span className="text-xs text-fg-faint ml-auto">units become tasks on the board</span>
      </button>
      {open && (
        <div className="px-4 pb-3 max-h-[50vh] overflow-y-auto">
          <MarkdownContent text={plan} />
        </div>
      )}
      {thread?.planMode && (
        <div className="flex items-center justify-end gap-2 px-3 py-2 border-t border-line">
          <button
            className="btn-secondary px-3 flex items-center gap-2"
            onClick={buildHere}
            disabled={busy}
            title="Leave plan mode and build in this checkout"
          >
            <Hammer size={16} />
            {thread.mode === "worktree" ? "Build in worktree" : "Build here"}
          </button>
          {thread.mode === "local" && (
            <button
              className="btn-primary px-3 flex items-center gap-2"
              onClick={buildInWorktree}
              disabled={busy}
              title="Move to a new worktree, leave plan mode and build there"
            >
              <GitBranch size={16} />
              {busy ? "Starting…" : "Build in worktree"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
