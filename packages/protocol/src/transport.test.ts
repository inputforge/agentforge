import type { Server } from "node:net";
import type { TLSSocket } from "node:tls";
import { afterEach, describe, expect, it } from "vitest";

import { argsOf, openRpc } from "./rpc.ts";
import { RpcClient } from "./rpcClient.ts";
import { newId, newSecret } from "./secrets.ts";
import { connectSecure, listenSecure, type PeerIdentity } from "./transport.ts";

const servers: Server[] = [];
const sockets: TLSSocket[] = [];

afterEach(() => {
  for (const socket of sockets.splice(0)) {
    socket.destroy();
  }
  for (const server of servers.splice(0)) {
    server.close();
  }
});

const deviceId = newId();
const deviceSecret = newSecret();

async function serve() {
  const accepted: PeerIdentity[] = [];
  const rejected: string[] = [];
  const server = await listenSecure(
    { host: "127.0.0.1", port: 0 },
    {
      onConnection: (socket, identity) => {
        accepted.push(identity);
        const rpc = openRpc(socket);
        rpc.onRequest((method, params) => ({ args: argsOf(params), method }));
      },
      onRejected: (error) => rejected.push(error.message),
      secretFor: (identity) =>
        identity.kind === "device" && identity.deviceId === deviceId ? deviceSecret : null,
    },
  );
  servers.push(server);
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { accepted, port, rejected };
}

describe("TLS-PSK transport", () => {
  it("carries JSON-RPC calls for a device holding the right secret", async () => {
    const { accepted, port } = await serve();
    const socket = await connectSecure({
      host: "127.0.0.1",
      identity: { deviceId, kind: "device" },
      port,
      secret: deviceSecret,
    });
    sockets.push(socket);
    expect(socket.getProtocol()).toBe("TLSv1.2");
    expect(socket.getCipher().name).toBe("ECDHE-PSK-CHACHA20-POLY1305");

    const client = new RpcClient(
      socket,
      { onClose() {}, onEvent() {}, onPtyData() {}, onPtyExit() {} },
      { heartbeat: false },
    );
    await expect(client.call("projects.update", ["p1", { name: "x" }, undefined])).resolves.toEqual(
      { args: ["p1", { name: "x" }], method: "projects.update" },
    );
    expect(accepted).toEqual([{ deviceId, kind: "device" }]);

    const bytes = new Uint8Array([0, 1, 254, 255]);
    const echoed = (await client.call("attachments.upload", [
      { data: bytes, name: undefined },
    ])) as {
      args: [Record<string, unknown>];
    };
    expect(Object.keys(echoed.args[0])).toEqual(["data"]);
    expect(echoed.args[0].data).toBeInstanceOf(Uint8Array);
    expect([...(echoed.args[0].data as Uint8Array)]).toEqual([...bytes]);
  });

  it("refuses a wrong secret and an unknown identity before any RPC", async () => {
    const { accepted, port } = await serve();
    await expect(
      connectSecure({
        host: "127.0.0.1",
        identity: { deviceId, kind: "device" },
        port,
        secret: newSecret(),
      }),
    ).rejects.toThrow("refused this device");
    await expect(
      connectSecure({
        host: "127.0.0.1",
        identity: { kind: "pair", tokenId: "0011223344556677" },
        port,
        secret: newSecret(),
      }),
    ).rejects.toThrow("refused the pairing link");
    expect(accepted).toEqual([]);
  });
});
