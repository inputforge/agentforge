import { clsx } from "clsx";
import {
  Bot,
  ClipboardList,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitBranchPlus,
  GitCommit,
  GitFork,
  GitPullRequestArrow,
  Info,
  LoaderCircle,
  RotateCcw,
  Target,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { GitBranchInfo, ProjectThread, Thread } from "../../types";
import { AGENTS } from "../../lib/agents";
import { IconButton } from "../layout/IconButton";
import { Select } from "../ui/Select";
import type { SelectOption } from "../ui/Select";
import { WorktreeStartPoint } from "./CheckoutPicker";

const NO_BRANCHES: GitBranchInfo[] = [];

/** Run an action, reporting failure as a toast. */
function useAction() {
  const addNotification = useStore((s) => s.addNotification);
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async (name: string, action: () => Promise<unknown>, success?: string) => {
      setBusy(name);
      try {
        await action();
        if (success) {
          addNotification({ message: success, type: "info" });
        }
      } catch (error) {
        addNotification({ message: (error as Error).message, type: "error" });
      } finally {
        setBusy(null);
      }
    },
    [addNotification],
  );
  return { busy, run };
}

/** One line of the panel: an icon, its content, and an optional trailing control. */
function Row({
  icon: Icon,
  children,
  tone = "text-fg-faint",
  title,
}: {
  icon: LucideIcon;
  children: ReactNode;
  tone?: string;
  title?: string;
}) {
  return (
    <div className="flex items-center gap-2 h-8 px-3 min-w-0" title={title}>
      <Icon size={16} className={clsx("flex-shrink-0", tone)} />
      <div className="flex items-center gap-2 flex-1 min-w-0 text-sm text-fg">{children}</div>
    </div>
  );
}

/** A row that is itself an action. */
function ActionRow({
  icon: Icon,
  label,
  onClick,
  disabled,
  title,
  children,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={clsx(
        "flex items-center gap-2 w-full h-8 px-3 text-left text-sm transition-colors not-disabled:hover:bg-hover disabled:opacity-40",
        "text-fg-muted hover:text-fg",
      )}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      <Icon size={16} className="flex-shrink-0" />
      <span className="flex-1 truncate">{label}</span>
      {children}
    </button>
  );
}

function Section({ children }: { children: ReactNode }) {
  return <div className="py-1 border-t border-line first:border-t-0">{children}</div>;
}

function AgentSection({ thread }: { thread: Thread }) {
  const project = useStore((s) => s.projects.find((p) => p.id === thread.projectId));
  const { busy, run } = useAction();
  const handleRestart = useCallback(
    () => run("restart", () => api.threads.restart(thread.id), "Agent restarted."),
    [run, thread.id],
  );
  const handleExitPlan = useCallback(
    () =>
      run(
        "plan",
        () => api.threads.exitPlanMode(thread.id),
        "Plan mode off: the agent may now edit.",
      ),
    [run, thread.id],
  );

  return (
    <Section>
      <Row icon={FolderGit2} title={thread.cwd}>
        <span className="flex-shrink-0">{project?.name ?? "Unknown project"}</span>
        {/* rtl truncates from the left, keeping the path's tail; bdi keeps its slashes in place */}
        <span className="truncate font-mono text-xs text-fg-faint" dir="rtl">
          <bdi>{thread.cwd}</bdi>
        </span>
      </Row>
      <Row icon={Bot}>
        <span>{AGENTS[thread.agentType].name}</span>
        {thread.initiative && (
          <span className="flex items-center gap-1 text-xs text-accent">
            <Target size={16} />
            Coordinator
          </span>
        )}
        <span className="ml-auto">
          <IconButton
            icon={busy === "restart" ? LoaderCircle : RotateCcw}
            spin={busy === "restart"}
            label="Restart the agent process; the conversation is kept"
            onClick={handleRestart}
            disabled={busy !== null}
          />
        </span>
      </Row>
      {thread.planMode && (
        <ActionRow
          icon={ClipboardList}
          label={busy === "plan" ? "Leaving plan mode…" : "Exit plan mode"}
          title="Plan mode is read-only. Let the agent edit files."
          onClick={handleExitPlan}
          disabled={busy !== null}
        />
      )}
    </Section>
  );
}

function GitSection({ thread, onShowDiff }: { thread: ProjectThread; onShowDiff: () => void }) {
  const diff = useStore((s) => s.diffs[thread.id]);
  const branches = useStore((s) => s.branchesByProject[thread.projectId]) ?? NO_BRANCHES;
  const addNotification = useStore((s) => s.addNotification);
  const { busy, run } = useAction();
  const [moveOptionsOpen, setMoveOptionsOpen] = useState(false);
  const [startPoint, setStartPoint] = useState("");
  const [carryChanges, setCarryChanges] = useState(true);
  const toggleMoveOptions = useCallback(() => setMoveOptionsOpen((open) => !open), []);
  const worktree = thread.mode === "worktree";
  const checkedOut = branches.find((b) => b.current)?.name;
  const base = thread.baseBranch ?? "";

  const baseOptions = useMemo<SelectOption<string>[]>(
    () =>
      branches
        .filter((branch) => branch.name !== thread.branch)
        .map((b) => ({ label: b.name, value: b.name })),
    [branches, thread.branch],
  );
  const handleBase = useCallback(
    (branch: string) => void run("base", () => api.threads.setBaseBranch(thread.id, branch)),
    [run, thread.id],
  );
  const handleCommit = useCallback(
    () => run("commit", () => api.threads.commit(thread.id)),
    [run, thread.id],
  );
  const handleMove = useCallback(
    () =>
      run(
        "move",
        () => api.threads.moveToWorktree(thread.id, { startPoint, carryChanges }),
        "Moved to its own worktree.",
      ),
    [carryChanges, run, startPoint, thread.id],
  );
  const handleRebase = useCallback(
    () =>
      run("rebase", async () => {
        const result = await api.threads.rebase(thread.id);
        if (result.conflicted) {
          addNotification({
            message: result.resolving
              ? "Rebase hit conflicts; the agent is resolving them."
              : "Rebase hit conflicts and was aborted.",
            threadId: thread.id,
            type: "rebase-conflict",
          });
        }
      }),
    [run, thread.id, addNotification],
  );
  const fileCount = diff?.files.length ?? 0;
  const showsDiff = worktree || !thread.initiative;
  const canCommit = showsDiff && fileCount > 0 && !thread.planMode && !thread.verification;
  const canMove = busy === null && thread.status !== "running";

  return (
    <Section>
      <Row icon={GitBranch} tone={worktree ? "text-accent" : undefined}>
        <span
          className="truncate font-mono text-xs"
          title={worktree ? (thread.branch ?? undefined) : undefined}
        >
          {worktree
            ? thread.branch
            : thread.verification
              ? "Worker checkout"
              : (checkedOut ?? "Current checkout")}
        </span>
        {!worktree && !thread.verification && (
          <span className="flex-shrink-0 text-fg-faint">local checkout</span>
        )}
      </Row>
      {worktree && baseOptions.length > 0 && (
        <Row icon={GitFork}>
          <span className="flex-shrink-0 text-fg-faint">onto</span>
          <Select
            compact
            label="Base branch"
            title="Base for the diff and rebase"
            className="flex-1 min-w-0"
            value={base}
            placeholder={base}
            options={baseOptions}
            disabled={busy !== null}
            onChange={handleBase}
          />
        </Row>
      )}
      {showsDiff && (
        <ActionRow icon={FileDiff} label="Changes" title="Open the diff" onClick={onShowDiff}>
          {diff && (
            <span className="flex items-center gap-2">
              <span className="text-fg-faint">
                {fileCount} {fileCount === 1 ? "file" : "files"}
              </span>
              <span className="text-success">+{diff.totalAdditions}</span>
              <span className="text-danger">−{diff.totalDeletions}</span>
            </span>
          )}
        </ActionRow>
      )}
      {canCommit && (
        <ActionRow
          icon={GitCommit}
          label={busy === "commit" ? "Committing…" : "Commit"}
          title="Ask the agent to commit its changes"
          onClick={handleCommit}
          disabled={busy !== null}
        />
      )}
      {!worktree && !thread.verification && (
        <>
          {moveOptionsOpen && (
            <div className="flex flex-wrap items-center gap-2 px-3 py-2">
              <WorktreeStartPoint
                projectId={thread.projectId}
                placeholder="HEAD"
                value={startPoint}
                onChange={setStartPoint}
              />
              <label className="flex items-center gap-2 text-fg-muted">
                <input
                  type="checkbox"
                  checked={carryChanges}
                  onChange={(event) => setCarryChanges(event.target.checked)}
                />
                Carry uncommitted changes
              </label>
            </div>
          )}
          <ActionRow
            icon={GitBranchPlus}
            label={busy === "move" ? "Moving…" : "Move to worktree"}
            title={
              moveOptionsOpen
                ? "Move with the selected options"
                : "Choose how to move this thread to a worktree"
            }
            onClick={moveOptionsOpen ? handleMove : toggleMoveOptions}
            disabled={!canMove}
          />
        </>
      )}
      {worktree && diff?.isDiverged && (
        <ActionRow
          icon={GitPullRequestArrow}
          label={busy === "rebase" ? "Rebasing…" : `Rebase onto ${base}`}
          onClick={handleRebase}
          disabled={busy !== null}
        />
      )}
    </Section>
  );
}

/** Shows or hides the metadata box; the choice is remembered. */
export function MetadataToggle() {
  const open = useStore((s) => s.threadLayout.metadata);
  const toggle = useStore((s) => s.toggleMetadata);
  return (
    <IconButton
      icon={Info}
      label={open ? "Hide metadata" : "Show metadata: checkout, agent, branch and changes"}
      active={open}
      onClick={toggle}
    />
  );
}

/**
 * The thread's metadata panel: where it runs, which agent, its branch and changes, and the
 * git actions on them. A persistent box to the right of the chat.
 */
export function ThreadMetadata({ thread }: { thread: ProjectThread }) {
  const showPanel = useStore((s) => s.showPanel);
  const showDiff = useCallback(() => showPanel("diff"), [showPanel]);

  return (
    <section
      aria-label="Thread metadata"
      className="overflow-hidden rounded border border-line bg-sidebar"
    >
      <AgentSection thread={thread} />
      <GitSection thread={thread} onShowDiff={showDiff} />
    </section>
  );
}
