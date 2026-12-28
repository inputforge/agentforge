import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";

import type { RequestPermissionRequest } from "@agentclientprotocol/sdk/unstable";

import type { AgentType } from "@agentforge/common/types";
import { resolveAntigravityPath } from "./antigravityExecutable.ts";
import { spawnClaudeAcpProcess } from "./claudeAcpChannel.ts";
import { codexService, NOT_INSTALLED_ERROR } from "./CodexService.ts";

/** The command recorded on a thread for its agent type. */
export function buildCommand(agentType: AgentType, customCommand?: string): string {
  switch (agentType) {
    case "claude-code": {
      return "claude-agent-acp";
    }
    case "codex": {
      return "codex-acp";
    }
    case "antigravity": {
      return "agy acp";
    }
    case "custom": {
      const command = customCommand?.trim();
      if (!command) {
        throw new Error("a custom agent needs a command");
      }
      return command;
    }
  }
}

function parseCommand(cmd: string): { executable: string; args: string[] } | null {
  const parts: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  for (const ch of cmd) {
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === " " && !inSingle && !inDouble) {
      if (current) {
        parts.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) {
    parts.push(current);
  }
  return parts.length === 0 ? null : { args: parts.slice(1), executable: parts[0] };
}

/**
 * Start an ACP agent speaking ndJSON over stdio in `cwd`.
 *
 * `detached` (POSIX) makes the agent its own process-group leader, so killProcessTree() can
 * signal it and every grandchild it shells out to without touching Electron or sibling
 * agents. Windows has no group signalling; there only the direct child is killed.
 */
export function spawnAgentProcess(
  agentType: AgentType,
  command: string,
  cwd: string,
): ChildProcess {
  if (agentType === "claude-code") {
    return spawnClaudeAcpProcess(cwd);
  }
  const spawnOpts = {
    cwd,
    detached: process.platform !== "win32",
    env: { ...process.env, TERM: "xterm-256color" },
    stdio: ["pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe"],
  };
  if (agentType === "codex") {
    // Single source of truth for resolution (CODEX_ACP_PATH → PATH). A packaged app has cwd
    // `/` and launchd's PATH, so a bare name does not resolve there.
    const executable = codexService.resolveBinaryPath();
    if (!executable) {
      throw new Error(NOT_INSTALLED_ERROR);
    }
    return spawn(executable, [], spawnOpts);
  }
  if (agentType === "antigravity") {
    const executable = resolveAntigravityPath();
    if (!executable) {
      throw new Error(
        "Antigravity CLI (agy) was not found. Install it on PATH or set ANTIGRAVITY_PATH to its absolute path.",
      );
    }
    return spawn(executable, ["acp"], spawnOpts);
  }
  const parsed = parseCommand(command);
  if (!parsed) {
    throw new Error("Invalid or empty custom command");
  }
  return spawn(parsed.executable, parsed.args, spawnOpts);
}

/**
 * Kill `proc` and everything it spawned. Signals the negative pid (the whole group, see
 * spawnAgentProcess); falls back to the direct child on win32 or when the group is gone.
 */
export function killProcessTree(
  proc: ChildProcess | null,
  signal: NodeJS.Signals = "SIGTERM",
): void {
  if (!proc) {
    return;
  }
  if (process.platform !== "win32" && proc.pid) {
    try {
      process.kill(-proc.pid, signal);
      return;
    } catch {
      // Fall through to killing just the direct child.
    }
  }
  proc.kill(signal);
}

/** Give an ACP process a chance to shut down, even when nobody is awaiting its exit. */
export function terminateAgentProcess(proc: ChildProcess, graceMs = 2000): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      proc.off("close", finish);
      resolve();
    };
    const timer = setTimeout(() => {
      killProcessTree(proc, "SIGKILL");
      finish();
    }, graceMs);
    timer.unref();
    proc.once("close", finish);
    killProcessTree(proc);
  });
}

/**
 * Options whose `optionId` escalates the session's *mode* rather than approving the one
 * tool call in front of us. Claude offers these on `ExitPlanMode`, phrased as permissions;
 * `bypassPermissions` disables prompting for the rest of the session.
 *
 * Verified against a live claude-agent-acp session; `ExitPlanMode` offers, in order:
 *   [0] allow_always  bypassPermissions  "Yes, and bypass permissions"
 *   [1] allow_always  auto
 *   [2] allow_always  acceptEdits
 *   [3] allow_once    default
 *   [4] reject_once   plan               "No, keep planning"
 */
const MODE_ESCALATING_OPTION_IDS = new Set(["bypassPermissions", "acceptEdits", "auto"]);

/**
 * Pick an option that approves *this* tool call and nothing beyond it: `allow_once` over
 * `allow_always`, never a mode escalation. Null when nothing safe is on offer — the old
 * `options[0]` fallback is what selected `bypassPermissions`.
 */
export function pickNarrowestAllow(options: RequestPermissionRequest["options"]) {
  const safe = options.filter((o) => !MODE_ESCALATING_OPTION_IDS.has(o.optionId));
  return (
    safe.find((o) => o.kind === "allow_once") ?? safe.find((o) => o.kind === "allow_always") ?? null
  );
}

export function pickReject(options: RequestPermissionRequest["options"]) {
  return (
    options.find((o) => o.kind === "reject_once") ??
    options.find((o) => o.kind === "reject_always") ??
    null
  );
}
