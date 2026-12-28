import {
  AlarmClock,
  AlarmClockOff,
  Archive,
  ArrowLeft,
  ChevronRight,
  CircleCheck,
  Copy,
  FolderInput,
  Link,
  MailOpen,
  Pencil,
  Pin,
  PinOff,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { ThreadOrganizing } from "@agentforge/common/rpc";
import { threadLink } from "@agentforge/common/threadLink";
import { moveBlocker, restBlocker } from "../../lib/threadRest";
import { snoozeOptions } from "../../lib/snooze";
import { useStore } from "../../store";
import type { ProjectThread } from "../../types";
import { ProjectMark } from "../projects/ProjectMark";
import { MenuDivider } from "../ui/MenuGroup";

type Page = "main" | "snooze" | "copy" | "move" | "delete";

const wakeTime = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

function Command({
  icon: Icon,
  onSelect,
  children,
  detail,
  disabled,
  autoFocus,
  title,
  more,
  danger,
}: {
  icon?: LucideIcon;
  onSelect: () => void;
  children: ReactNode;
  detail?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  title?: string;
  more?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className={danger ? "btn-ghost text-danger" : "btn-ghost"}
      disabled={disabled}
      autoFocus={autoFocus}
      title={title}
      onClick={onSelect}
    >
      {Icon && <Icon size={16} />}
      {children}
      {detail && <span className="ml-auto pl-4 text-xs text-fg-faint">{detail}</span>}
      {more && <ChevronRight size={12} className="ml-auto" />}
    </button>
  );
}

function useMoveTargets(thread: ProjectThread) {
  const projects = useStore((s) => s.projects);
  const serverOfProject = useStore((s) => s.serverOfProject);
  return useMemo(
    () =>
      projects.filter(
        ({ id }) =>
          id !== thread.projectId && serverOfProject[id] === serverOfProject[thread.projectId],
      ),
    [projects, serverOfProject, thread.projectId],
  );
}

function DeletePage({ thread, close }: { thread: ProjectThread; close: () => void }) {
  const deleteThread = useStore((s) => s.deleteThread);
  const remove = useCallback(() => {
    close();
    void deleteThread(thread.id);
  }, [close, deleteThread, thread.id]);
  return (
    <div className="w-60 p-2">
      <p className="font-medium wrap-break-word text-fg-strong">Delete {thread.title}?</p>
      <p className="mt-1 text-fg-muted">
        This stops its agent and deletes the conversation
        {thread.mode === "worktree" && ", along with its worktree and any uncommitted changes"}. It
        can’t be undone.
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <button autoFocus type="button" className="btn-ghost" onClick={close}>
          Cancel
        </button>
        <button type="button" className="btn-danger" onClick={remove}>
          Delete thread
        </button>
      </div>
    </div>
  );
}

export function ThreadCommands({
  thread,
  rename,
  close,
}: {
  thread: ProjectThread;
  rename: () => void;
  close: () => void;
}) {
  const [page, setPage] = useState<Page>("main");
  const [openedAt] = useState(() => Date.now());
  const organizeThread = useStore((s) => s.organizeThread);
  const archiveThread = useStore((s) => s.archiveThread);
  const regenerateTitle = useStore((s) => s.regenerateTitle);
  const moveThread = useStore((s) => s.moveThreadToProject);
  const targets = useMoveTargets(thread);
  const notify = useStore((s) => s.addNotification);
  const organize = (change: ThreadOrganizing) => {
    close();
    void organizeThread(thread.id, change);
  };
  const copy = async (text: string) => {
    close();
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      notify({ type: "error", message: `Copy failed. ${(error as Error).message}` });
    }
  };
  const back = (
    <Command icon={ArrowLeft} autoFocus onSelect={() => setPage("main")}>
      Back
    </Command>
  );
  const blocker = restBlocker(thread);
  const cannotMove =
    moveBlocker(thread) ??
    (targets.length === 0 ? "Add another project on this server first" : undefined);

  if (page === "delete") return <DeletePage thread={thread} close={close} />;
  if (page === "snooze") {
    return (
      <>
        {back}
        <MenuDivider />
        {snoozeOptions(openedAt).map(({ label, until }) => (
          <Command
            key={label}
            detail={wakeTime.format(until)}
            onSelect={() => organize({ snoozedUntil: until })}
          >
            {label}
          </Command>
        ))}
      </>
    );
  }
  if (page === "move") {
    return (
      <>
        {back}
        <p className="w-60 px-3 py-1 text-xs text-fg-muted">
          {thread.mode === "worktree"
            ? `The conversation continues in a new worktree. The branch ${thread.branch} stays in this project.`
            : "The conversation continues in the other project’s checkout. Files stay here."}
        </p>
        <MenuDivider />
        {targets.map((project) => (
          <button
            key={project.id}
            type="button"
            className="btn-ghost"
            title={project.localPath}
            onClick={() => {
              close();
              void moveThread(thread.id, project.id);
            }}
          >
            <ProjectMark project={project} />
            <span className="max-w-48 truncate">{project.name}</span>
          </button>
        ))}
      </>
    );
  }
  if (page === "copy") {
    return (
      <>
        {back}
        <MenuDivider />
        <Command onSelect={() => void copy(thread.title)}>Title</Command>
        <Command onSelect={() => void copy(thread.cwd)}>Working directory</Command>
        {thread.branch && <Command onSelect={() => void copy(thread.branch!)}>Branch name</Command>}
        <Command onSelect={() => void copy(thread.id)}>Thread ID</Command>
      </>
    );
  }
  return (
    <>
      <Command
        icon={thread.pinned ? PinOff : Pin}
        onSelect={() => organize({ pinned: !thread.pinned })}
      >
        {thread.pinned ? "Unpin" : "Pin"}
      </Command>
      {thread.snoozedUntil === undefined ? (
        <Command
          icon={AlarmClock}
          disabled={blocker !== undefined}
          title={blocker}
          more
          onSelect={() => setPage("snooze")}
        >
          Snooze
        </Command>
      ) : (
        <Command
          icon={AlarmClockOff}
          detail={wakeTime.format(thread.snoozedUntil)}
          onSelect={() => organize({ snoozedUntil: null })}
        >
          End snooze
        </Command>
      )}
      {thread.settledAt === undefined ? (
        <Command
          icon={CircleCheck}
          disabled={blocker !== undefined}
          title={blocker}
          onSelect={() => organize({ settled: true })}
        >
          Settle
        </Command>
      ) : (
        <Command icon={Undo2} onSelect={() => organize({ settled: false })}>
          Unsettle
        </Command>
      )}
      {!thread.unread && (
        <Command icon={MailOpen} onSelect={() => organize({ unread: true })}>
          Mark unread
        </Command>
      )}
      <MenuDivider />
      <Command
        icon={Pencil}
        onSelect={() => {
          close();
          rename();
        }}
      >
        Rename…
      </Command>
      <Command
        icon={Sparkles}
        title="Its agent writes a title from the conversation"
        onSelect={() => {
          close();
          void regenerateTitle(thread.id);
        }}
      >
        Regenerate title
      </Command>
      <Command
        icon={FolderInput}
        disabled={cannotMove !== undefined}
        title={cannotMove}
        more
        onSelect={() => setPage("move")}
      >
        Move to project
      </Command>
      <MenuDivider />
      <Command icon={Link} onSelect={() => void copy(threadLink(thread.id))}>
        Copy link
      </Command>
      <Command icon={Copy} more onSelect={() => setPage("copy")}>
        Copy other
      </Command>
      <MenuDivider />
      <Command
        icon={Archive}
        title="Stop the agent and move this thread to the archive"
        onSelect={() => {
          close();
          void archiveThread(thread.id);
        }}
      >
        Archive
      </Command>
      <Command icon={Trash2} danger onSelect={() => setPage("delete")}>
        Delete…
      </Command>
    </>
  );
}
