/**
 * `agentforge-server`: run a server, or manage the one already running.
 *
 *   agentforge-server [serve] [--data-dir DIR] [--listen HOST:PORT | --no-listen]
 *   agentforge-server pair --host HOST [--data-dir DIR]
 *   agentforge-server devices [--data-dir DIR]
 *   agentforge-server revoke DEVICE_ID [--data-dir DIR]
 *
 * The management commands talk to the running server over its local socket, so they see
 * the same state it does and need no access of their own beyond the user's.
 *
 * Started by the desktop app, the server is given a Node IPC channel: it reports readiness
 * over it, and exits when it closes, so a crashed app never leaves agents running.
 */

import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { PairedDevice, PairingInvite, RemoteAccess } from "@agentforge/common/rpc";
import { connectLocal, localSocketPath, RpcClient } from "@agentforge/protocol";
import packageJson from "../package.json" with { type: "json" };
import { connectFleet } from "./services/fleet.ts";
import { DEFAULT_REMOTE_PORT } from "./services/serverConfig.ts";
import { startServer } from "./server.ts";

const USAGE = `Usage:
  agentforge-server [serve] [--data-dir DIR] [--listen HOST:PORT | --no-listen]
  agentforge-server pair --host HOST [--data-dir DIR]
  agentforge-server devices [--data-dir DIR]
  agentforge-server revoke DEVICE_ID [--data-dir DIR]

Data directory: --data-dir, else $AGENTFORGE_DATA_DIR, else ~/.agentforge-server.
--listen turns on remote access for this run; without it the saved setting applies.`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function parseListen(value: string): RemoteAccess {
  const match = /^(.*):(\d+)$/.exec(value);
  const host = match?.[1].replace(/^\[(.*)\]$/, "$1") || value;
  const port = match ? Number(match[2]) : DEFAULT_REMOTE_PORT;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    fail(`--listen wants HOST:PORT, got ${value}`);
  }
  return { host, port };
}

function checkGit(): Promise<void> {
  return new Promise((done) => {
    execFile("git", ["--version"], (error) => {
      if (error) {
        fail("git was not found on PATH. AgentForge needs git for every project.");
      }
      done();
    });
  });
}

async function serve(dataDir: string, remoteAccess: RemoteAccess | null | undefined) {
  await checkGit();
  const server = await startServer({ dataDir, remoteAccess, version: packageJson.version });
  const info = server.info();
  console.log(`AgentForge server "${info.name}" (${info.id})`);
  console.log(`  data:   ${dataDir}`);
  console.log(`  local:  ${server.socketPath}`);
  console.log(
    `  remote: ${info.remoteAccess ? `${info.remoteAccess.host}:${info.remoteAccess.port}` : "off"}`,
  );

  const stopFleet = connectFleet();
  let exiting = false;
  const exit = (reason: string) => {
    if (exiting) {
      return;
    }
    exiting = true;
    stopFleet();
    console.log(`stopping (${reason})`);
    void server.shutdown().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error("shutdown failed:", error);
        process.exit(1);
      },
    );
  };
  process.on("SIGINT", () => exit("SIGINT"));
  process.on("SIGTERM", () => exit("SIGTERM"));
  if (process.send) {
    process.on("disconnect", () => exit("parent went away"));
    process.send({ socketPath: server.socketPath, type: "ready" });
  }
}

async function withServer<T>(dataDir: string, work: (rpc: RpcClient) => Promise<T>): Promise<T> {
  const channel = await connectLocal(localSocketPath(dataDir)).catch(() =>
    fail(`No server is running for ${dataDir}. Start one with: agentforge-server serve`),
  );
  const rpc = new RpcClient(
    channel,
    { onClose: () => {}, onEvent: () => {}, onPtyData: () => {}, onPtyExit: () => {} },
    { heartbeat: false },
  );
  try {
    return await work(rpc);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    rpc.close();
  }
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "data-dir": { type: "string" },
      help: { short: "h", type: "boolean" },
      host: { type: "string" },
      listen: { type: "string" },
      "no-listen": { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const dataDir = resolve(
    values["data-dir"] ?? process.env.AGENTFORGE_DATA_DIR ?? join(homedir(), ".agentforge-server"),
  );
  const [command = "serve", ...rest] = positionals;

  switch (command) {
    case "serve": {
      if (values.listen && values["no-listen"]) {
        fail("--listen and --no-listen contradict each other");
      }
      const remoteAccess = values["no-listen"]
        ? null
        : values.listen
          ? parseListen(values.listen)
          : undefined;
      await serve(dataDir, remoteAccess);
      return;
    }
    case "pair": {
      if (!values.host) {
        fail("pair needs --host: the address the new device will use to reach this server");
      }
      const invite = await withServer(
        dataDir,
        (rpc) => rpc.call("devices.invite", [values.host]) as Promise<PairingInvite>,
      );
      console.log(invite.link);
      console.error(
        `Valid once, until ${new Date(invite.expiresAt).toLocaleTimeString()}. ` +
          "Anyone with this link can pair: share it privately.",
      );
      return;
    }
    case "devices": {
      const devices = await withServer(
        dataDir,
        (rpc) => rpc.call("devices.list", []) as Promise<PairedDevice[]>,
      );
      if (devices.length === 0) {
        console.log("No paired devices.");
      }
      for (const device of devices) {
        const seen = device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : "never";
        console.log(
          `${device.id}  ${device.name}  ${device.connected ? "connected" : `last seen ${seen}`}`,
        );
      }
      return;
    }
    case "revoke": {
      const [id] = rest;
      if (!id) {
        fail("revoke needs a device id; list them with: agentforge-server devices");
      }
      await withServer(dataDir, (rpc) => rpc.call("devices.revoke", [id]));
      console.log(`Revoked ${id}.`);
      return;
    }
    default: {
      fail(USAGE);
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exit(1);
});
