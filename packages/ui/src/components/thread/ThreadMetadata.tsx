import { clsx } from "clsx";
import {
  Bot,
  ClipboardList,
  FileDiff,
  Folder,
  GitBranch,
  GitBranchPlus,
  GitCommit,
  GitFork,
  GitPullRequestArrow,
  PanelTop,
  LoaderCircle,
  Monitor,
  RotateCcw,
  Target,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";

import { api } from "../../lib/api";
import { useThreadMachine } from "../../hooks/useThreadMachine";
import { isPinned, useStore } from "../../store";
import type { GitBranchInfo, ProjectThread, Thread } from "../../types";
import { AGENTS } from "../../lib/agents";
import { IconButton } from "../layout/IconButton";
import { CopyButton } from "../ui/CopyButton";
import { Select } from "../ui/Select";
import { Popover } from "../ui/Popover";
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
    <div className="flex items-center gap-2 h-8 px-4 min-w-0" title={title}>
      <Icon size={16} strokeWidth={1.75} className={clsx("flex-shrink-0", tone)} />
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
        "flex items-center gap-2 w-full h-8 px-4 text-left text-sm transition-colors not-disabled:hover:bg-hover disabled:opacity-40",
        "text-fg-muted hover:text-fg",
      )}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      <Icon size={16} strokeWidth={1.75} className="flex-shrink-0" />
      <span className="flex-1 truncate">{label}</span>
      {children}
    </button>
  );
}

function Section({ children }: { children: ReactNode }) {
  return <div className="py-2 border-t border-line first:border-t-0">{children}</div>;
}

function AgentSection({ thread }: { thread: Thread }) {
  const machine = useThreadMachine(thread.projectId);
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
      {machine && (
        <Row icon={Monitor}>
          <span className="truncate">
            <span className="sr-only">Machine </span>
            {machine}
          </span>
        </Row>
      )}
      <Row icon={Folder} title={thread.cwd}>
        <span className="flex-1 truncate">
          {thread.mode === "worktree"
            ? "Worktree"
            : thread.verification
              ? "Worker checkout"
              : "Local checkout"}
        </span>
        <CopyButton label="Copy checkout path" text={thread.cwd} />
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
            label="Restart the agent and keep the conversation"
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
  const onCarryChanges = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setCarryChanges(event.target.checked),
    [],
  );
  const toggleMoveOptions = useCallback(() => setMoveOptionsOpen((open) => !open), []);
  const worktree = thread.mode === "worktree";
  const checkedOut = branches.find((b) => b.current)?.name;
  const initialBranch = useStore(
    (s) => s.projects.find((p) => p.id === thread.projectId)?.baseBranch,
  );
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
  const empty = useStore((s) => s.hasCommits[thread.projectId] === false);
  const canMove = !empty && busy === null && thread.status !== "running";

  // The watcher sends changes only. Seed counts for an already-dirty checkout
  // without overwriting a newer live event or racing a request from the diff tab.
  const needsDiff = showsDiff && !diff;
  const diffOpen = useStore(
    (s) =>
      s.threadLayout.open.includes("diff") &&
      (s.threadLayout.dockOf.diff === "bottom" ||
        isPinned(s.sidebarLayout, "right") ||
        s.sidebarOverlay === "right"),
  );
  useEffect(() => {
    if (!needsDiff || diffOpen) return;
    let current = true;
    void api.threads
      .getDiff(thread.id)
      .then((value) => {
        const state = useStore.getState();
        if (current && !state.diffs[thread.id]) state.setDiff(thread.id, value);
      })
      .catch(() => {
        // Keep the changes action available. The full diff panel reports failures and can retry.
      });
    return () => {
      current = false;
    };
  }, [thread.id, needsDiff, diffOpen]);

  return (
    <Section>
      <Row icon={GitBranch} tone={worktree ? "text-accent" : undefined}>
        <span className="truncate" title={(worktree ? thread.branch : checkedOut) ?? undefined}>
          {worktree
            ? thread.branch
            : thread.verification
              ? "Worker branch"
              : (checkedOut ?? (empty ? initialBranch : "Current checkout"))}
        </span>
        {empty && <span className="ml-auto shrink-0 text-xs text-fg-faint">No commits</span>}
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
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate text-xs text-fg-faint">
                {fileCount} {fileCount === 1 ? "file" : "files"}
              </span>
              <span className="shrink-0 font-mono text-xs text-success">
                +{diff.totalAdditions.toLocaleString()}
              </span>
              <span className="shrink-0 font-mono text-xs text-danger">
                −{diff.totalDeletions.toLocaleString()}
              </span>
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
                <input type="checkbox" checked={carryChanges} onChange={onCarryChanges} />
                Carry uncommitted changes
              </label>
              <div className="flex w-full justify-end gap-2">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy !== null}
                  onClick={toggleMoveOptions}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!canMove}
                  onClick={handleMove}
                >
                  {busy === "move" ? "Moving…" : "Move"}
                </button>
              </div>
            </div>
          )}
          {!moveOptionsOpen && (
            <ActionRow
              icon={GitBranchPlus}
              label="Move to worktree…"
              title={
                empty
                  ? "Make the first commit before creating a worktree."
                  : "Choose how to move this thread to a worktree"
              }
              onClick={toggleMoveOptions}
              disabled={!canMove}
            />
          )}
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

/** Keep the wide-layout preference when switching to a temporary popover. */
export function MetadataToggle({ thread, compact }: { thread: ProjectThread; compact: boolean }) {
  const pinned = useStore((s) => s.threadLayout.metadata);
  const toggle = useStore((s) => s.toggleMetadata);
  const [shown, setShown] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const open = compact ? shown : pinned;
  const togglePopover = useCallback(() => setShown((value) => !value), []);
  const close = useCallback(() => setShown(false), []);
  return (
    <>
      <IconButton
        buttonRef={anchor}
        icon={PanelTop}
        label={open ? "Hide metadata" : "Show metadata"}
        active={open}
        onClick={compact ? togglePopover : toggle}
      />
      {compact && (
        <Popover anchor={anchor} open={shown} onClose={close} align="end">
          <ThreadMetadata thread={thread} onClose={close} />
        </Popover>
      )}
    </>
  );
}

/**
 * The thread's metadata panel: where it runs, which agent, its branch and changes, and the
 * git actions on them. Floats over the chat's top-right corner and stays put as it scrolls.
 */
export function ThreadMetadata({
  thread,
  onClose,
}: {
  thread: ProjectThread;
  onClose?: () => void;
}) {
  const showPanel = useStore((s) => s.showPanel);
  const showDiff = useCallback(() => {
    onClose?.();
    showPanel("diff");
  }, [showPanel, onClose]);

  return (
    <section
      aria-label="Thread metadata"
      className={
        onClose
          ? "w-68"
          : "absolute top-3 right-4 z-10 w-68 max-h-[calc(100%-1.5rem)] overflow-y-auto rounded-lg border border-line bg-raised animate-fade-in"
      }
    >
      <AgentSection thread={thread} />
      <GitSection thread={thread} onShowDiff={showDiff} />
    </section>
  );
}
