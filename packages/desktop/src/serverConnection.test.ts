import { duplexPair } from "node:stream";
import { expect, it, vi } from "vitest";

import { argsOf, notify, openRpc, serveRequests, WIRE } from "@agentforge/protocol";
import { ServerConnection } from "./serverConnection.ts";

vi.mock("./logger.ts", () => ({ createLogger: () => ({ warn: vi.fn() }) }));

function openTestServer() {
  const subscriptions: unknown[] = [];
  const [client, server] = duplexPair();
  const rpc = openRpc(server);
  serveRequests(rpc, () => ({ name: "test" }));
  rpc.onNotification((method, params) => {
    if (method === WIRE.ptySubscribe) subscriptions.push(argsOf(params)[0]);
  });
  return { client, rpc, subscriptions };
}

it("reconnects live shells without clearing the output of an exited shell", async () => {
  const first = openTestServer();
  const second = openTestServer();
  const listener = {
    onChange: vi.fn(),
    onEvent: vi.fn(),
    onPtyData: vi.fn(),
    onPtyExit: vi.fn(),
  };
  const connection = new ServerConnection({
    address: null,
    id: "local",
    kind: "local",
    listener,
    name: "test",
    open: vi.fn().mockResolvedValueOnce(first.client).mockResolvedValueOnce(second.client),
  });

  try {
    connection.connect();
    await vi.waitFor(() => expect(connection.isConnected()).toBe(true));
    connection.ptySubscribe("finished");
    connection.ptySubscribe("live");
    await vi.waitFor(() => expect(first.subscriptions).toEqual(["finished", "live"]));

    notify(first.rpc, WIRE.ptyExit, ["finished", 42]);
    await vi.waitFor(() =>
      expect(listener.onPtyExit).toHaveBeenCalledWith("local", "finished", 42),
    );

    first.client.destroy();
    await vi.waitFor(() => expect(connection.isConnected()).toBe(false));
    connection.connect();
    await vi.waitFor(() => expect(second.subscriptions).toContain("live"));
    expect(second.subscriptions).toEqual(["live"]);
    expect(listener.onPtyData).toHaveBeenCalledExactlyOnceWith("local", "live", "\x1bc");
  } finally {
    connection.stop();
    first.rpc.dispose();
    second.rpc.dispose();
  }
});
