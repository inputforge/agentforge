import { Readable, Writable } from "node:stream";

import { ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk/unstable";
import type { SessionConfigOption } from "@agentclientprotocol/sdk/unstable";

import { AGENT_TYPES } from "@agentforge/common/types";
import type { AgentConfigCategory, AgentConfigOption, AgentType } from "@agentforge/common/types";
import { AcpConnection } from "./acpConnection.ts";
import { buildCommand, killProcessTree, spawnAgentProcess } from "./agentProcess.ts";

export const CONFIG_CATEGORIES: readonly AgentConfigCategory[] = [
  "model",
  "thought_level",
  "model_config",
  "mode",
];

/**
 * The mode value AgentForge owns: a plan-mode thread is read-only by its own flag, so
 * neither entering nor leaving plan is a composer choice.
 */
const PLAN_MODE_VALUE = "plan";

function categoryOf(option: SessionConfigOption): AgentConfigCategory | null {
  const category = option.category ?? (option.id === "model" ? "model" : null);
  return CONFIG_CATEGORIES.find((known) => known === category) ?? null;
}

/**
 * The agent's settings the composer offers, in category order. `planMode` drops the
 * permission mode: changing it would take the session out of plan.
 */
export function readAgentConfig(
  config: SessionConfigOption[] | null | undefined,
  planMode = false,
): AgentConfigOption[] | null {
  const options = (config ?? []).flatMap((option): AgentConfigOption[] => {
    const category = categoryOf(option);
    if (option.type !== "select" || !category || (planMode && category === "mode")) {
      return [];
    }
    const choices = option.options
      .flatMap((entry) => ("options" in entry ? entry.options : [entry]))
      .filter(({ value }) => category !== "mode" || value !== PLAN_MODE_VALUE)
      .map(({ name, value, description }) =>
        description ? { description, id: value, name } : { id: value, name },
      );
    return [
      {
        category,
        choices,
        current: option.currentValue,
        id: option.id,
        name: option.name,
        ...(option.description && { description: option.description }),
      },
    ];
  });
  options.sort(
    (a, b) => CONFIG_CATEGORIES.indexOf(a.category) - CONFIG_CATEGORIES.indexOf(b.category),
  );
  return options.length > 0 ? options : null;
}

/**
 * Starting an agent can be slow: Claude runs the repo's hooks and plugins first, which takes
 * half a minute in some repos.
 */
const DISCOVERY_TIMEOUT_MS = 60_000;
/** Long enough that reopening the picker is instant, short enough to see a CLI upgrade. */
const CACHE_TTL_MS = 10 * 60_000;

const discovered = new Map<string, { at: number; config: Promise<AgentConfigOption[] | null> }>();

/**
 * The settings a new session of this agent would offer in `cwd`. Cached, and shared between
 * concurrent callers, because each lookup starts a whole agent process.
 */
export function discoverConfig(
  cwd: string,
  agentType: AgentType,
  customCommand?: string,
): Promise<AgentConfigOption[] | null> {
  const key = JSON.stringify([cwd, agentType, customCommand ?? null]);
  const cached = discovered.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.config;
  }
  const config = readFreshConfig(cwd, agentType, customCommand);
  discovered.set(key, { at: Date.now(), config });
  // A failure is not remembered: the next open retries.
  config.catch(() => {
    if (discovered.get(key)?.config === config) {
      discovered.delete(key);
    }
  });
  return config;
}

async function readFreshConfig(cwd: string, agentType: AgentType, customCommand?: string) {
  if (!AGENT_TYPES.includes(agentType)) {
    throw new Error("Unknown agent type.");
  }
  const proc = spawnAgentProcess(agentType, buildCommand(agentType, customCommand), cwd);
  proc.stderr?.resume();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => {
    proc.once("error", reject);
    proc.once("close", (code) =>
      reject(new Error(`Agent exited while loading its settings (${code ?? "no exit code"}).`)),
    );
    timeout = setTimeout(
      () => reject(new Error("The agent timed out while loading its settings.")),
      DISCOVERY_TIMEOUT_MS,
    );
  });
  try {
    const connection = new AcpConnection(
      ndJsonStream(Writable.toWeb(proc.stdin!), Readable.toWeb(proc.stdout!)),
      {
        requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
        sessionUpdate: async () => {},
      },
    );
    const init = await Promise.race([
      connection.initialize({ clientCapabilities: {}, protocolVersion: PROTOCOL_VERSION }),
      stopped,
    ]);
    const response = await Promise.race([
      init.agentCapabilities?.sessionCapabilities?.options
        ? connection.sessionOptions({ cwd })
        : connection.newSession({ cwd, mcpServers: [] }),
      stopped,
    ]);
    return readAgentConfig(response.configOptions);
  } finally {
    clearTimeout(timeout);
    killProcessTree(proc);
  }
}
