import { clsx } from "clsx";
import { ArrowLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import { useCallback, useState } from "react";

import type { useSubagents } from "../../hooks/useSubagents";
import { AGENTS } from "../../lib/agents";
import { RelativeTime } from "../ui/RelativeTime";
import { useStore } from "../../store";
import type { ProjectThread, Subagent } from "../../types";
import { IconButton } from "../layout/IconButton";
import { EmptyState } from "../ui/EmptyState";
import { ThreadChat } from "./ThreadChat";

const STATUS = {
  created: ["Ready", "text-fg-muted"],
  running: ["Running", "text-running"],
  completed: ["Completed", "text-success"],
  failed: ["Failed", "text-danger"],
  cancelled: ["Cancelled", "text-fg-muted"],
  interrupted: ["Interrupted", "text-attention"],
} as const;

function SubagentRow({ child, inspect }: { child: Subagent; inspect: (id: string) => void }) {
  const openThread = useStore((s) => s.openThread);
  const live = useStore((s) => s.threads.find((t) => t.id === child.threadId));
  const open = useCallback(() => openThread(child.threadId), [child.threadId, openThread]);
  const view = useCallback(() => inspect(child.threadId), [child.threadId, inspect]);
  const [label, tone] = STATUS[child.status];
  const agent = AGENTS[child.agentType];
  const Icon = agent.icon;
  return (
    <li className="flex items-center gap-2 border-b border-line pr-2">
      <button
        type="button"
        onClick={view}
        title={`Inspect ${child.title}`}
        className="flex min-w-0 flex-1 flex-col gap-1 px-4 py-2 text-left hover:bg-hover"
      >
        <span className="flex w-full min-w-0 items-center gap-2 text-sm">
          <Icon size={16} className="shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1 truncate font-medium text-fg-strong">{child.title}</span>
          <span className={clsx("shrink-0 text-xs", tone)}>{label}</span>
        </span>
        <span className="w-full truncate text-xs text-fg-muted">
          {agent.name} ·{" "}
          {child.lifetime === "disposable"
            ? "Disposable"
            : child.archivedAt
              ? "Archived"
              : "Persistent"}
          {child.kind === "scout" && " · Read only"} ·{" "}
          <RelativeTime at={child.finishedAt ?? child.createdAt} />
        </span>
        {child.result && (
          <span className="line-clamp-2 w-full break-words text-sm text-fg">{child.result}</span>
        )}
      </button>
      {live ? (
        <IconButton icon={ArrowUpRight} label={`Open ${child.title} as a thread`} onClick={open} />
      ) : (
        <IconButton icon={ChevronRight} label={`View ${child.title} transcript`} onClick={view} />
      )}
    </li>
  );
}

export function SubagentPanel({
  thread,
  runs,
}: {
  thread: ProjectThread;
  runs: ReturnType<typeof useSubagents>;
}) {
  const tools = useStore((s) => s.chats[thread.id]?.agentforgeTools);
  const [selected, select] = useState<string>();
  const child = runs.items?.find((item) => item.threadId === selected);
  const back = useCallback(() => select(undefined), []);
  const openThread = useStore((s) => s.openThread);
  const open = useCallback(() => {
    if (selected) openThread(selected);
  }, [selected, openThread]);
  if (runs.error)
    return <EmptyState title="Couldn’t load subagents" hint={runs.error} onRetry={runs.retry} />;
  if (!runs.items) return <p className="p-4 text-sm text-fg-muted">Loading subagents…</p>;
  if (!runs.items.length)
    return (
      <EmptyState
        title="No subagents"
        hint={
          thread.planMode
            ? "Plan mode is read-only. Exit plan mode before asking this agent to delegate."
            : tools === false
              ? "This agent didn’t connect to the AgentForge tools. Choose an agent with MCP over ACP support to delegate work."
              : "Ask the agent in this thread to delegate work. Persistent and disposable runs will appear here."
        }
      />
    );
  if (child)
    return (
      <section aria-label="Subagent transcript" className="flex h-full min-w-0 flex-col">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-2">
          <IconButton icon={ArrowLeft} label="Back to subagents" onClick={back} />
          <span className="flex-1 truncate text-sm font-medium text-fg-strong" title={child.title}>
            {child.title}
          </span>
          <span className={clsx("text-xs", STATUS[child.status][1])}>
            {STATUS[child.status][0]}
          </span>
          {child.lifetime === "persistent" && child.archivedAt === null && (
            <IconButton icon={ArrowUpRight} label="Open this thread" onClick={open} />
          )}
        </div>
        <div className="min-h-0 flex-1">
          <ThreadChat
            key={child.threadId}
            threadId={child.threadId}
            readOnlyFrom={child.parentId}
            showDecision={false}
          />
        </div>
      </section>
    );
  return (
    <ul className="h-full overflow-auto" aria-label="Subagent runs">
      {runs.items.map((item) => (
        <SubagentRow key={item.threadId} child={item} inspect={select} />
      ))}
    </ul>
  );
}
