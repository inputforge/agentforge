import { Bot, ClipboardList, ExternalLink, User, UserCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { Task } from "../../types";

const SOURCE: Record<Task["source"], { icon: LucideIcon; label: string }> = {
  agent: { icon: Bot, label: "agent" },
  issue: { icon: ExternalLink, label: "issue" },
  plan: { icon: ClipboardList, label: "plan" },
  user: { icon: User, label: "you" },
};

const FOR_USER = { icon: UserCheck, label: "for you" };

export function TaskSourceTag({ task }: { task: Task }) {
  const { icon: Icon, label } = task.assignee === "user" ? FOR_USER : SOURCE[task.source];
  const content = (
    <span className="flex items-center gap-1 text-xs text-fg-faint">
      <Icon size={16} />
      {label}
    </span>
  );
  return task.externalUrl ? (
    <a href={task.externalUrl} target="_blank" rel="noreferrer" title={task.externalUrl}>
      {content}
    </a>
  ) : (
    content
  );
}
