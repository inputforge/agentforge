/**
 * Server settings that outlive a restart: its display name and remote access.
 *
 * A JSON file beside the database rather than a table, so an operator can read and edit it
 * on a headless machine.
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import type { RemoteAccess } from "@agentforge/common/rpc";

export interface ServerConfig {
  name: string;
  remoteAccess: RemoteAccess | null;
}

export const DEFAULT_REMOTE_PORT = 7420;

const configPath = (dataDir: string) => join(dataDir, "server.json");

export function validRemoteAccess(access: RemoteAccess): RemoteAccess {
  const host = typeof access?.host === "string" ? access.host.trim() : "";
  const port = access?.port;
  if (!host) {
    throw new Error("Enter the address to listen on, such as 0.0.0.0.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("The port must be a whole number from 1 to 65535.");
  }
  return { host, port };
}

export function loadServerConfig(dataDir: string): ServerConfig {
  const fallback: ServerConfig = { name: hostname(), remoteAccess: null };
  let stored: Partial<ServerConfig>;
  try {
    stored = JSON.parse(readFileSync(configPath(dataDir), "utf8")) as Partial<ServerConfig>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return fallback;
    }
    throw new Error(`${configPath(dataDir)} is not valid JSON`, { cause: error });
  }
  return {
    name: typeof stored.name === "string" && stored.name.trim() ? stored.name : fallback.name,
    remoteAccess: stored.remoteAccess ? validRemoteAccess(stored.remoteAccess) : null,
  };
}

export function saveServerConfig(dataDir: string, config: ServerConfig): void {
  const path = configPath(dataDir);
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}
