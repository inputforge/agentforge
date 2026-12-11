/**
 * Launching, session options and small parsing helpers for a Claude Code ACP agent.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { join } from "node:path";

import { isExecutableFile, whichSync } from "../lib/which.ts";
import { MAX_WAIT_SECONDS } from "./turnWaits.ts";

export const CLAUDE_NOT_INSTALLED_ERROR =
  "claude was not found. Set CLAUDE_CODE_EXECUTABLE to the claude binary, or install " +
  "Claude Code so that it is on your PATH.";

/**
 * Resolution order: `CLAUDE_CODE_EXECUTABLE` (an explicit override) → PATH lookup →
 * null. Mirrors `CodexService.resolveBinaryPath()`; neither binary ships with the app.
 */
export function resolveClaudePath(): string | null {
  const configured = process.env.CLAUDE_CODE_EXECUTABLE;
  if (configured) {
    return isExecutableFile(configured) ? configured : null;
  }
  return whichSync("claude");
}

/**
 * The adapter is bundled next to server.js by packages/server/scripts/bundle.ts. It is a
 * separate entry because claude-agent-acp only exposes a stdio server, not an embeddable
 * agent.
 */
const AGENT_ENTRY = join(import.meta.dirname, "claude-agent-acp.js");

/**
 * Runs the bundled claude-agent-acp adapter as a child process on the server's own runtime:
 * plain Node when headless, Electron's Node inside the desktop app (`ELECTRON_RUN_AS_NODE`
 * is a no-op for plain Node), so no other `node` is needed. The adapter finds the user's
 * `claude` through CLAUDE_CODE_EXECUTABLE; its own per-arch fallback does not exist
 * inside an asar, hence resolving from PATH here.
 *
 * `detached` makes the child its own process group so killProcessTree() can take down
 * the adapter and the `claude` it spawns without touching Electron or sibling agents.
 */
export function spawnClaudeAcpProcess(cwd: string): ChildProcess {
  const claudePath = resolveClaudePath();
  if (!claudePath) {
    throw new Error(CLAUDE_NOT_INSTALLED_ERROR);
  }
  return spawn(process.execPath, [AGENT_ENTRY], {
    cwd,
    detached: process.platform !== "win32",
    env: {
      ...process.env,
      CLAUDE_CODE_EXECUTABLE: claudePath,
      ELECTRON_RUN_AS_NODE: "1",
      // Claude cuts every MCP call off at a wall-clock limit (60s by default) that progress
      // notifications do not extend, so wait_for_threads failed after a minute whatever
      // timeout the agent asked for. A minute over the longest wait lets it answer itself.
      MCP_TOOL_TIMEOUT: String((MAX_WAIT_SECONDS + 60) * 1000),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
}

/**
 * Claude Code's own tools for starting and steering other agents. AgentForge replaces them
 * with its `agentforge` MCP thread tools, so that every agent the user's agents start is a
 * thread on the board rather than an invisible in-process subagent. `Task` is `Agent`'s
 * former name.
 */
export const CLAUDE_CROSS_THREAD_TOOLS = [
  "Agent",
  "Task",
  "SendMessage",
  "ListAgents",
  "TeamCreate",
  "TeamDelete",
  "Workflow",
];

/** `_meta` for claude-agent-acp's session/new, load and fork. */
export function claudeSessionMeta() {
  return { claudeCode: { options: { disallowedTools: CLAUDE_CROSS_THREAD_TOOLS } } };
}
