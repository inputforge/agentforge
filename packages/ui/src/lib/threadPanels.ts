import { Boxes, Workflow, FileDiff, ListChecks, Target, Terminal } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { ThreadPanel } from "../store";

/** `label` names a tab; `name` reads inside a sentence ("Open the diff"). */
export const PANELS: Record<ThreadPanel, { label: string; name: string; icon: LucideIcon }> = {
  subagents: { icon: Workflow, label: "Subagents", name: "subagents" },
  artifacts: { icon: Boxes, label: "Artifacts", name: "artifacts" },
  diff: { icon: FileDiff, label: "Diff", name: "the diff" },
  initiative: { icon: Target, label: "Initiative", name: "the initiative" },
  shell: { icon: Terminal, label: "Shell", name: "the shell" },
  tasks: { icon: ListChecks, label: "Tasks", name: "the tasks" },
};
