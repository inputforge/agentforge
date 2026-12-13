import { SiClaude } from "@icons-pack/react-simple-icons";
import { Bot, CodeXml, Orbit } from "lucide-react";
import type { ComponentType } from "react";

import type { AgentType } from "../types";

export type AgentIcon = ComponentType<{ size?: number; className?: string }>;

export const AGENTS: Record<AgentType, { name: string; icon: AgentIcon }> = {
  "claude-code": { icon: SiClaude, name: "Claude Code" },
  codex: { icon: CodeXml, name: "Codex" },
  antigravity: { icon: Orbit, name: "Antigravity" },
  custom: { icon: Bot, name: "Custom ACP" },
};
