import { CircleAlert, CircleCheck, Circle, LoaderCircle, Plus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback } from "react";
import type { ReactNode } from "react";

import { LOCAL_SERVER_ID } from "@agentforge/common/ipc";
import { useAgentExecutables } from "../../hooks/useAgentExecutables";
import { useStore } from "../../store";

function Step({
  icon: Icon,
  iconClass,
  title,
  action,
  children,
}: {
  icon: LucideIcon;
  iconClass: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 py-4">
      <Icon size={20} className={`shrink-0 ${iconClass}`} />
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-medium text-fg-strong">{title}</h2>
        <div className="mt-1 text-sm wrap-break-word text-fg-muted">{children}</div>
      </div>
      {action}
    </li>
  );
}

/** First run: the two things AgentForge cannot work without, and whether each is in place. */
export function Welcome() {
  const addProject = useStore((s) => s.addProject);
  const handleAdd = useCallback(() => void addProject(), [addProject]);
  // The first project goes on this machine unless the user paired a server first.
  const { executables, refresh } = useAgentExecutables(LOCAL_SERVER_ID);

  const agents = executables && [
    { name: "Claude Code", ...executables.claude },
    { name: "Codex", ...executables.codex },
    { name: "Antigravity", ...executables.antigravity },
  ];
  const found = agents?.filter((agent) => agent.path) ?? [];
  const missing = agents !== undefined && found.length === 0;

  return (
    <div className="flex h-full flex-col items-center justify-center-safe overflow-y-auto px-4 py-8">
      <section className="w-full max-w-120">
        <h1 className="text-lg font-semibold text-fg-strong">Set up AgentForge</h1>
        <p className="mt-1 text-sm text-fg-muted">
          Direct coding agents across your repositories, each in its own thread.
        </p>
        <ol className="mt-4 divide-y divide-line border-y border-line">
          <Step
            icon={!agents ? LoaderCircle : missing ? CircleAlert : CircleCheck}
            iconClass={
              !agents ? "animate-spin text-fg-faint" : missing ? "text-attention" : "text-success"
            }
            title="An agent"
            action={
              missing && (
                <button type="button" className="btn-secondary" onClick={refresh}>
                  Check again
                </button>
              )
            }
          >
            {!agents
              ? "Looking for agents on your PATH…"
              : missing
                ? agents.map((agent) => <p key={agent.name}>{agent.detail}</p>)
                : `Found ${new Intl.ListFormat().format(found.map((agent) => agent.name))}.`}
          </Step>
          <Step
            icon={Circle}
            iconClass="text-fg-faint"
            title="A git repository"
            action={
              <button type="button" className="btn-primary" onClick={handleAdd}>
                <Plus size={16} />
                Add project
              </button>
            }
          >
            Agents work in it directly or in their own worktrees.
          </Step>
        </ol>
      </section>
    </div>
  );
}
