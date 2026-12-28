import { Readable, Writable } from "node:stream";

import { ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk/unstable";
import type { InitializeResponse } from "@agentclientprotocol/sdk/unstable";

import type { AgentType } from "@agentforge/common/types";
import { AcpConnection } from "./acpConnection.ts";
import type { AcpClientHandlers } from "./acpConnection.ts";
import { spawnAgentProcess, terminateAgentProcess } from "./agentProcess.ts";

interface OneOffAgent {
  agentType: AgentType;
  command: string;
  cwd: string;
  timeoutMs: number;
  /** Completes "The agent … while" in an error. */
  activity: string;
  onUpdate?: AcpClientHandlers["sessionUpdate"];
}

/** Runs an agent process for one exchange outside any thread, refusing every permission. */
export async function withOneOffAgent<T>(
  { agentType, command, cwd, timeoutMs, activity, onUpdate }: OneOffAgent,
  exchange: (connection: AcpConnection, init: InitializeResponse) => Promise<T>,
): Promise<T> {
  const proc = spawnAgentProcess(agentType, command, cwd);
  proc.stderr?.resume();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => {
    proc.once("error", reject);
    proc.once("close", (code) =>
      reject(new Error(`Agent exited while ${activity} (${code ?? "no exit code"}).`)),
    );
    timeout = setTimeout(
      () => reject(new Error(`The agent timed out while ${activity}.`)),
      timeoutMs,
    );
  });
  try {
    const connection = new AcpConnection(
      ndJsonStream(Writable.toWeb(proc.stdin!), Readable.toWeb(proc.stdout!)),
      {
        requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
        sessionUpdate: onUpdate ?? (async () => {}),
      },
    );
    const run = async () =>
      exchange(
        connection,
        await connection.initialize({ clientCapabilities: {}, protocolVersion: PROTOCOL_VERSION }),
      );
    return await Promise.race([run(), stopped]);
  } finally {
    clearTimeout(timeout);
    void terminateAgentProcess(proc);
  }
}
