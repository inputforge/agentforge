import {
  ArrowRightLeft,
  BookOpen,
  Brain,
  CircleStop,
  ClipboardCheck,
  FileDiff,
  FilePen,
  FilePlus,
  FileText,
  Files,
  FileX,
  Globe,
  Hourglass,
  ListChecks,
  ListPlus,
  ListTodo,
  MessageSquarePlus,
  MessagesSquare,
  Plug,
  Search,
  Send,
  Sparkles,
  Target,
  Terminal,
  Wrench,
} from "lucide-react";
import type { LucideIcon, LucideProps } from "lucide-react";
import { createElement } from "react";

import type { AcpToolCall } from "../types";
import { toolCallLabel } from "./toolCalls";

/** AgentForge's own MCP tools, by name. The same concept keeps the icon DESIGN.md gives it. */
const AGENTFORGE_TOOLS: Record<string, LucideIcon> = {
  acknowledge_initiative_handoff: ClipboardCheck,
  create_doc: FilePlus,
  create_task: ListPlus,
  get_initiative: Target,
  interrupt_thread: CircleStop,
  list_docs: Files,
  list_tasks: ListChecks,
  list_threads: MessagesSquare,
  read_doc: FileText,
  read_thread: MessagesSquare,
  report_assignment: ClipboardCheck,
  report_verification: ClipboardCheck,
  review_assignment: FileDiff,
  send_message: Send,
  set_initiative_decision: Target,
  set_initiative_goal: Target,
  set_milestone_dependencies: ListChecks,
  spawn_agent: MessageSquarePlus,
  start_initiative: Target,
  update_doc: FilePen,
  update_task: ListChecks,
  wait_for_threads: Hourglass,
};

/** Agent-native tools whose ACP kind is `other`, recognised by how their title starts. */
const TITLE_PREFIXES: [string, LucideIcon][] = [
  ["Load skill", Sparkles],
  ["Skill", Sparkles],
  ["ToolSearch", Wrench],
  ["TodoWrite", ListTodo],
  ["Update todos", ListTodo],
  ["WebSearch", Search],
  ["WebFetch", Globe],
];

const KINDS: Record<string, LucideIcon> = {
  delete: FileX,
  edit: FilePen,
  execute: Terminal,
  fetch: Globe,
  move: ArrowRightLeft,
  read: BookOpen,
  search: Search,
  switch_mode: ClipboardCheck,
  think: Brain,
};

function iconFor(call: Pick<AcpToolCall, "kind" | "title">): LucideIcon {
  const { server, tool } = toolCallLabel(call.title);
  if (tool) {
    return (server === null && AGENTFORGE_TOOLS[tool]) || Plug;
  }
  const prefixed = TITLE_PREFIXES.find(([prefix]) => call.title.startsWith(prefix));
  return prefixed?.[1] ?? KINDS[call.kind] ?? Terminal;
}

/** The icon for a tool call: its tool when known, else its ACP kind. */
export function ToolCallIcon({
  call,
  ...props
}: { call: Pick<AcpToolCall, "kind" | "title"> } & LucideProps) {
  return createElement(iconFor(call), props);
}
