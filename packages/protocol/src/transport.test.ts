import type { AddressInfo, Server } from "node:net";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { MessageChannel } from "./channel.ts";
import { type Identity, fingerprint } from "./identity.ts";
import { generateKeyPair } from "./noise.ts";
import { createPairingToken, type PairingToken } from "./pairing.ts";
import { connectLocal, connectSecure, listenLocal, listenSecure, pairSecure } from "./transport.ts";

const identity = (): Identity => {
  const keyPair = generateKeyPair();
  return { id: fingerprint(keyPair.publicKey), keyPair };
};

const nextMessage = (channel: MessageChannel) =>
  new Promise<unknown>((resolve) => channel.onMessage(resolve));

interface Harness {
  server: Server;
  port: number;
  serverIdentity: Identity;
  paired: Map<string, string>;
  tokens: Map<string, PairingToken>;
  accepted: MessageChannel[];
  rejected: string[];
}

const servers: Server[] = [];
const channels: MessageChannel[] = [];

afterEach(() => {
  for (const channel of channels.splice(0)) {
    channel.close();
  }
  for (const server of servers.splice(0)) {
    server.close();
  }
});

async function startServer(): Promise<Harness> {
  const serverIdentity = identity();
  const paired = new Map<string, string>();
  const tokens = new Map<string, PairingToken>();
  const accepted: MessageChannel[] = [];
  const rejected: string[] = [];
  const server = await listenSecure(
    { host: "127.0.0.1", port: 0 },
    {
      identity: serverIdentity,
      isPaired: (key) => paired.has(key.toString("hex")),
      onPaired: (key, name) => paired.set(key.toString("hex"), name),
      redeemPairingToken: (id) => {
        const token = tokens.get(id.toString("hex"));
        tokens.delete(id.toString("hex"));
        return token?.secret ?? null;
      },
    },
    (channel) => {
      accepted.push(channel);
      channels.push(channel);
      // Echo, so a test can see a round trip through both cipher states.
      channel.onMessage((message) => channel.send(message));
    },
    (error) => rejected.push(error.message),
  );
  servers.push(server);
  return {
    accepted,
    paired,
    port: (server.address() as AddressInfo).port,
    rejected,
    server,
    serverIdentity,
    tokens,
  };
}

function invite(harness: Harness): PairingToken {
  const token = createPairingToken();
  harness.tokens.set(token.id.toString("hex"), token);
  return token;
}

describe("secure transport", () => {
  it("pairs, then reconnects with the pinned keys", async () => {
    const harness = await startServer();
    const client = identity();
    const options = {
      host: "127.0.0.1",
      identity: client,
      port: harness.port,
      serverKey: harness.serverIdentity.keyPair.publicKey,
    };

    const pairing = await pairSecure({ ...options, deviceName: "laptop", token: invite(harness) });
    channels.push(pairing);
    expect(harness.paired.get(client.keyPair.publicKey.toString("hex"))).toBe("laptop");
    pairing.send({ hello: "pair" });
    expect(await nextMessage(pairing)).toEqual({ hello: "pair" });

    const session = await connectSecure(options);
    channels.push(session);
    expect(session.peerKey?.equals(harness.serverIdentity.keyPair.publicKey)).toBe(true);
    expect(harness.accepted.at(-1)?.peerKey?.equals(client.keyPair.publicKey)).toBe(true);
    session.send({ hello: "again" });
    expect(await nextMessage(session)).toEqual({ hello: "again" });
  });

  it("refuses a device that never paired", async () => {
    const harness = await startServer();
    await expect(
      connectSecure({
        host: "127.0.0.1",
        identity: identity(),
        port: harness.port,
        serverKey: harness.serverIdentity.keyPair.publicKey,
      }),
    ).rejects.toThrow("refused this device");
    expect(harness.rejected).toEqual(["unpaired device"]);
  });

  it("burns a pairing token on first use", async () => {
    const harness = await startServer();
    const token = invite(harness);
    const options = {
      deviceName: "a",
      host: "127.0.0.1",
      port: harness.port,
      serverKey: harness.serverIdentity.keyPair.publicKey,
      token,
    };
    channels.push(await pairSecure({ ...options, identity: identity() }));
    await expect(pairSecure({ ...options, identity: identity() })).rejects.toThrow(
      "refused the pairing link",
    );
  });

  it("refuses to pair when the token secret is wrong", async () => {
    const harness = await startServer();
    const token = invite(harness);
    const client = identity();
    await expect(
      pairSecure({
        deviceName: "a",
        host: "127.0.0.1",
        identity: client,
        port: harness.port,
        serverKey: harness.serverIdentity.keyPair.publicKey,
        token: { id: token.id, secret: Buffer.alloc(32) },
      }),
    ).rejects.toThrow();
    expect(harness.paired.size).toBe(0);
  });

  it("refuses a server whose key differs from the link", async () => {
    const harness = await startServer();
    await expect(
      pairSecure({
        deviceName: "a",
        host: "127.0.0.1",
        identity: identity(),
        port: harness.port,
        serverKey: generateKeyPair().publicKey,
        token: invite(harness),
      }),
    ).rejects.toThrow("does not match the pairing link");
    expect(harness.paired.size).toBe(0);
  });

  it("carries messages larger than one Noise frame", async () => {
    const harness = await startServer();
    const client = identity();
    const channel = await pairSecure({
      deviceName: "a",
      host: "127.0.0.1",
      identity: client,
      port: harness.port,
      serverKey: harness.serverIdentity.keyPair.publicKey,
      token: invite(harness),
    });
    channels.push(channel);
    const big = { blob: "x".repeat(300_000) };
    channel.send(big);
    expect(await nextMessage(channel)).toEqual(big);
  });
});

describe("local transport", () => {
  it("serves a user-only socket and refuses to start twice", async () => {
    const dir = mkdtempSync(join(tmpdir(), "af-sock-"));
    const path = join(dir, "s.sock");
    try {
      const server = await listenLocal(path, (channel) => {
        channels.push(channel);
        channel.onMessage((message) => channel.send(message));
      });
      servers.push(server);
      expect(statSync(path).mode & 0o777).toBe(0o600);

      const channel = await connectLocal(path);
      channels.push(channel);
      channel.send({ n: 1 });
      expect(await nextMessage(channel)).toEqual({ n: 1 });

      await expect(listenLocal(path, () => {})).rejects.toThrow("already running");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
