import { SiClaude } from "@icons-pack/react-simple-icons";
import { Bot, CodeXml } from "lucide-react";
import type { ComponentType } from "react";

import type { AgentType } from "../types";

export type AgentIcon = ComponentType<{ size?: number; className?: string }>;

export const AGENTS: Record<AgentType, { name: string; icon: AgentIcon }> = {
  "claude-code": { icon: SiClaude, name: "Claude Code" },
  codex: { icon: CodeXml, name: "Codex" },
  custom: { icon: Bot, name: "Custom ACP" },
};

export const AGENT_TYPES: readonly AgentType[] = ["claude-code", "codex", "custom"];
