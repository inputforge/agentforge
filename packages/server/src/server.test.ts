import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { PairingInvite, RemoteAccess, ServerInfo } from "@agentforge/common/rpc";
import {
  RpcClient,
  connectLocal,
  connectSecure,
  fingerprint,
  generateKeyPair,
  pairSecure,
  parsePairingLink,
} from "@agentforge/protocol";
import type { Identity, MessageChannel } from "@agentforge/protocol";
import { type RunningServer, startServer } from "./server.ts";

const quiet = { onEvent() {}, onPtyData() {}, onPtyExit() {} };

function client(channel: MessageChannel) {
  let closed!: () => void;
  const whenClosed = new Promise<void>((resolve) => (closed = resolve));
  const rpc = new RpcClient(channel, { ...quiet, onClose: () => closed() }, { heartbeat: false });
  return { rpc, whenClosed };
}

const withTimeout = <T>(promise: Promise<T>, ms = 5000) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), ms)),
  ]);

let running: RunningServer | null = null;
let dataDir = "";

afterEach(async () => {
  await running?.shutdown();
  running = null;
  rmSync(dataDir, { force: true, recursive: true });
});

describe("startServer", () => {
  it("moves remote access with a device connected, and shuts down with clients attached", async () => {
    dataDir = mkdtempSync(join(tmpdir(), "af-server-"));
    running = await startServer({ dataDir, remoteAccess: null, version: "test" });
    const local = client(await connectLocal(running.socketPath));
    const port = 40_000 + Math.floor(Math.random() * 20_000);
    const setAccess = (access: RemoteAccess | null) =>
      local.rpc.call("server.setRemoteAccess", [access]) as Promise<ServerInfo>;

    await setAccess({ host: "127.0.0.1", port });
    const invite = (await local.rpc.call("devices.invite", ["127.0.0.1"])) as PairingInvite;
    const link = parsePairingLink(invite.link);
    const keyPair = generateKeyPair();
    const device: Identity = { id: fingerprint(keyPair.publicKey), keyPair };
    const options = {
      host: link.host,
      identity: device,
      port: link.port,
      serverKey: link.serverKey,
    };
    const paired = client(await pairSecure({ ...options, deviceName: "test", token: link.token }));
    expect(((await paired.rpc.call("server.info", [])) as ServerInfo).id).toBe(running.info().id);

    // Applying what is already set must not try to bind the port twice.
    await setAccess({ host: "127.0.0.1", port });
    expect(paired.rpc.isOpen()).toBe(true);

    // Same port, new host: the old listener holds the port while a device is connected.
    const moved = await withTimeout(setAccess({ host: "0.0.0.0", port }));
    expect(moved.remoteAccess).toEqual({ host: "0.0.0.0", port });
    await withTimeout(paired.whenClosed);

    const reconnected = client(await connectSecure(options));
    expect(((await reconnected.rpc.call("server.info", [])) as ServerInfo).name).toBeTruthy();

    await withTimeout(running.shutdown());
    running = null;
    await withTimeout(Promise.all([local.whenClosed, reconnected.whenClosed]));
  });
});
