import { FolderGit2 } from "lucide-react";
import { Children, Fragment } from "react";
import type { ReactNode } from "react";

import { AGENTS } from "../../lib/agents";
import { useThreadMachine } from "../../hooks/useThreadMachine";
import { useStore } from "../../store";
import type { Thread } from "../../types";

/** A row's second line: short facts joined by middle dots. Empty parts are dropped. */
export function WorkMeta({ children }: { children: ReactNode }) {
  const shown = Children.toArray(children);
  if (!shown.length) {
    return null;
  }
  return (
    <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-fg-muted">
      {shown.map((part, index) => (
        <Fragment key={typeof part === "object" && "key" in part ? part.key : index}>
          {index > 0 && <span className="text-fg-faint">·</span>}
          {part}
        </Fragment>
      ))}
    </p>
  );
}

export function ProjectMeta({ projectId }: { projectId: string }) {
  const name = useStore((s) => s.projects.find((p) => p.id === projectId)?.name);
  if (!name) {
    return null;
  }
  return (
    <span className="flex min-w-0 items-center gap-1">
      <FolderGit2 size={12} className="shrink-0" />
      <span className="truncate">{name}</span>
    </span>
  );
}

export function AgentMeta({ thread, prefix }: { thread: Thread; prefix?: string }) {
  const machine = useThreadMachine(thread.projectId);
  const { icon: Icon, name } = AGENTS[thread.agentType];
  return (
    <span className="flex min-w-0 items-center gap-1">
      {prefix}
      <Icon size={12} className="shrink-0" />
      <span className="truncate">
        {name}
        {machine && ` · ${machine}`}
      </span>
    </span>
  );
}
