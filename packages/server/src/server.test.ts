import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { PairingInvite, RemoteAccess, ServerInfo } from "@agentforge/common/rpc";
import {
  RpcClient,
  connectLocal,
  connectSecure,
  decodeSecret,
  pairDevice,
  parsePairingLink,
} from "@agentforge/protocol";
import type { Duplex } from "node:stream";
import { directFleet } from "./services/directFleet.ts";
import { projectStmts } from "./db/index.ts";
import { type RunningServer, startServer } from "./server.ts";

const quiet = { onEvent() {}, onPtyData() {}, onPtyExit() {} };

function client(channel: Duplex) {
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
    const pairing = await pairDevice(link, "test", null);
    expect(pairing.serverId).toBe(running.info().id);
    // The link is spent once it has paired a device.
    await expect(pairDevice(link, "again", null)).rejects.toThrow("refused the pairing link");

    const options = {
      host: link.host,
      identity: { deviceId: pairing.deviceId, kind: "device" as const },
      port: link.port,
      secret: decodeSecret(pairing.secret),
    };
    const paired = client(await connectSecure(options));
    expect(((await paired.rpc.call("server.info", [])) as ServerInfo).id).toBe(running.info().id);
    const devices = (await local.rpc.call("devices.list", [])) as { id: string; name: string }[];
    expect(devices.map((d) => [d.id, d.name])).toEqual([[pairing.deviceId, "test"]]);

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

  it("replaces a device that re-pairs with proof of its old secret, and refuses revoked ones", async () => {
    dataDir = mkdtempSync(join(tmpdir(), "af-server-"));
    const port = 40_000 + Math.floor(Math.random() * 20_000);
    running = await startServer({
      dataDir,
      remoteAccess: { host: "127.0.0.1", port },
      version: "test",
    });
    const local = client(await connectLocal(running.socketPath));
    const invite = async () =>
      parsePairingLink(
        ((await local.rpc.call("devices.invite", ["127.0.0.1"])) as PairingInvite).link,
      );
    const listIds = async () =>
      ((await local.rpc.call("devices.list", [])) as { id: string }[]).map((d) => d.id);

    const first = await pairDevice(await invite(), "laptop", null);
    const forged = await pairDevice(await invite(), "other", {
      deviceId: first.deviceId,
      secret: Buffer.alloc(32),
    });
    expect(await listIds()).toEqual([first.deviceId, forged.deviceId]);

    const second = await pairDevice(await invite(), "laptop", {
      deviceId: first.deviceId,
      secret: decodeSecret(first.secret),
    });
    expect(await listIds()).toEqual([forged.deviceId, second.deviceId]);

    await local.rpc.call("devices.revoke", [second.deviceId]);
    await expect(
      connectSecure({
        host: "127.0.0.1",
        identity: { deviceId: second.deviceId, kind: "device" },
        port,
        secret: decodeSecret(second.secret),
      }),
    ).rejects.toThrow("refused this device");
    local.rpc.close();
  });
});

it("accepts direct fleet workers, isolates their controls and revokes the route", async () => {
  dataDir = mkdtempSync(join(tmpdir(), "af-direct-"));
  const host = "127.0.0.1",
    port = 40000 + Math.floor(Math.random() * 20000);
  running = await startServer({ dataDir, remoteAccess: { host, port }, version: "test" });
  const local = client(await connectLocal(running.socketPath));
  const source = "aaaaaaaaaaaaaaaa";
  const grant = (await local.rpc.call("fleet.grant", [source, "Peer"])) as {
    deviceId: string;
    secret: string;
  };
  const options = {
    host,
    port,
    identity: { kind: "device" as const, deviceId: grant.deviceId },
    secret: decodeSecret(grant.secret),
  };
  const peer = client(await connectSecure(options));
  await expect(peer.rpc.call("devices.list", [])).rejects.toThrow("unknown method");
  await expect(peer.rpc.call("fleet.grant", [source, "Peer"])).rejects.toThrow("unknown method");
  const projectId = "test-project";
  projectStmts.insert.run({
    id: projectId,
    name: "Test",
    baseBranch: "main",
    repoUrl: "",
    createdAt: 0,
    localPath: dataDir,
  });
  expect(await peer.rpc.call("projects.list", [])).toMatchObject([{ id: projectId }]);
  // Exercise the source transport against the loopback destination in the same fixture.
  const destination = "cccccccccccccccc";
  await local.rpc.call("fleet.connect", [
    { ...grant, host, port, id: destination, name: "Target" },
  ]);
  expect(await directFleet(null, {})).toMatchObject([
    { serverId: destination, projects: [{ id: projectId }] },
  ]);
  const child = (await directFleet(destination, {
    action: "spawn",
    worker: { kind: "worker", agentType: "codex", projectId, mode: "local" },
    sender: { id: "parent", title: "Peer" },
  })) as { threadId: string };
  expect(
    await peer.rpc.call("fleet.worker", [{ action: "read", threadId: child.threadId }]),
  ).toMatchObject({ threadId: child.threadId });
  const other = (await local.rpc.call("fleet.grant", ["bbbbbbbbbbbbbbbb", "Other"])) as {
    deviceId: string;
    secret: string;
  };
  const second = client(
    await connectSecure({
      ...options,
      identity: { kind: "device", deviceId: other.deviceId },
      secret: decodeSecret(other.secret),
    }),
  );
  await expect(
    second.rpc.call("fleet.worker", [{ action: "read", threadId: child.threadId }, source]),
  ).rejects.toThrow("Unknown remote worker");
  second.rpc.close();
  await local.rpc.call("fleet.disconnect", [destination, "outgoing"]);
  await expect(
    directFleet(destination, { action: "read", threadId: child.threadId }),
  ).rejects.toThrow("No direct connection");
  await local.rpc.call("fleet.disconnect", [source, "incoming"]);
  await withTimeout(peer.whenClosed);
  await expect(connectSecure(options)).rejects.toThrow();
  local.rpc.close();
});
