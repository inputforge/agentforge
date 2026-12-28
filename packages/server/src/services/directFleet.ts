import { z } from "zod";
import {
  connectSecure,
  decodeSecret,
  encodeSecret,
  newId,
  newSecret,
  RpcClient,
} from "@agentforge/protocol";
import { fleetPeers, type FleetPeer } from "../db/index.ts";
import type { ServerControl } from "../api/handlers.ts";

const id = z.string().regex(/^[a-z2-7]{16}$/);
const peerSchema = z.object({
  id,
  name: z.string(),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  deviceId: id,
  secret: z.string(),
});

async function call(peer: FleetPeer, method: "projects.list" | "fleet.worker", args: unknown[]) {
  const socket = await connectSecure({
    host: peer.host,
    port: peer.port,
    identity: { kind: "device", deviceId: peer.deviceId },
    secret: decodeSecret(peer.secret),
  });
  const rpc = new RpcClient(
    socket,
    { onClose() {}, onEvent() {}, onPtyData() {}, onPtyExit() {} },
    { heartbeat: false },
  );
  const timer = setTimeout(() => rpc.close(), 90000);
  try {
    return await rpc.call(method, args);
  } finally {
    clearTimeout(timer);
    rpc.close();
  }
}

export async function directFleet(serverId: string | null, input: unknown) {
  if (serverId !== null) {
    const peer = fleetPeers.get(serverId);
    if (!peer) throw new Error("No direct connection configured for this server.");
    return call(peer, "fleet.worker", [input]);
  }
  const results = await Promise.allSettled(
    fleetPeers.list().map(async (peer) => ({
      serverId: peer.id,
      name: peer.name,
      projects: await call(peer, "projects.list", []),
    })),
  );
  return results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
}

export function directControls(server: ServerControl) {
  function other(value: string) {
    const key = id.parse(value);
    if (key === server.info().id) throw new Error("Choose a different machine.");
    return key;
  }
  return {
    "fleet.grant": (source: string, name: string) => {
      const key = other(source);
      const label = z.string().trim().min(1).parse(name);
      const previous = fleetPeers.device(key);
      if (previous) server.revokeDevice(previous);
      const deviceId = newId(),
        secret = encodeSecret(newSecret());
      fleetPeers.grant(key, "Fleet · " + label, deviceId, secret);
      return { deviceId, secret };
    },
    "fleet.connect": async (raw: unknown) => {
      const peer = peerSchema.parse(raw);
      other(peer.id);
      await call(peer, "projects.list", []);
      fleetPeers.save(peer);
    },
    "fleet.disconnect": (otherId: string, direction: "incoming" | "outgoing") => {
      const key = other(otherId);
      if (direction === "outgoing") {
        fleetPeers.remove(key);
        return;
      }
      if (direction !== "incoming") throw new Error("Choose a route direction.");
      const device = fleetPeers.device(key);
      if (device) server.revokeDevice(device);
    },
    "fleet.peers": () => fleetPeers.list().map((peer) => peer.id),
  };
}
