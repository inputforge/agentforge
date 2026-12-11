import { Bot, ClipboardList, ExternalLink, User } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { Task } from "../../types";

const SOURCE: Record<Task["source"], { icon: LucideIcon; label: string }> = {
  agent: { icon: Bot, label: "agent" },
  issue: { icon: ExternalLink, label: "issue" },
  plan: { icon: ClipboardList, label: "plan" },
  user: { icon: User, label: "you" },
};

export function TaskSourceTag({ task }: { task: Task }) {
  const { icon: Icon, label } = SOURCE[task.source];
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
