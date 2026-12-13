import { useCallback, useEffect, useState } from "react";

import { api } from "../lib/api";

export interface AgentExecutable {
  path: string | null;
  /** How to install it, or why the check failed. */
  detail: string;
}

export interface AgentExecutables {
  claude: AgentExecutable;
  codex: AgentExecutable;
  antigravity: AgentExecutable;
}

/** Where the agents' binaries resolve to on a server; undefined while checking. */
export function useAgentExecutables(serverId: string): {
  executables: AgentExecutables | undefined;
  refresh: () => void;
} {
  const [executables, setExecutables] = useState<AgentExecutables>();

  useEffect(() => {
    if (executables) {
      return;
    }
    let active = true;
    void Promise.allSettled([
      api.agents.claudePath(serverId),
      api.integrations.codex.status(serverId),
      api.agents.antigravityPath(serverId),
    ]).then(([claude, codex, antigravity]) => {
      if (!active) {
        return;
      }
      setExecutables({
        claude: {
          detail:
            claude.status === "fulfilled"
              ? "Install Claude Code on your PATH or set CLAUDE_CODE_EXECUTABLE."
              : "Could not check the Claude Code path.",
          path: claude.status === "fulfilled" ? claude.value : null,
        },
        codex: {
          detail:
            codex.status === "fulfilled"
              ? (codex.value.error ?? "Install codex-acp on your PATH or set CODEX_ACP_PATH.")
              : "Could not check the Codex path.",
          path: codex.status === "fulfilled" ? codex.value.binaryPath : null,
        },
        antigravity: {
          detail:
            antigravity.status === "fulfilled"
              ? "Install Antigravity CLI (agy) on PATH or set ANTIGRAVITY_PATH."
              : "Could not check the Antigravity CLI path.",
          path: antigravity.status === "fulfilled" ? antigravity.value : null,
        },
      });
    });
    return () => {
      active = false;
    };
  }, [executables, serverId]);

  const refresh = useCallback(() => setExecutables(undefined), []);
  return { executables, refresh };
}
