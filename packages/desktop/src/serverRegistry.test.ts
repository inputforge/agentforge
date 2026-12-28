import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ServerRegistry } from "./serverRegistry.ts";

vi.mock("./logger.ts", () => ({ createLogger: () => ({ warn: vi.fn(), error: vi.fn() }) }));

it("discovers reachable directions, retries missing routes and persists manual exclusions", async () => {
  vi.useFakeTimers();
  const dir = mkdtempSync(join(tmpdir(), "af-discovery-"));
  const ids = ["a", "b", "c"];
  writeFileSync(
    join(dir, "servers.json"),
    JSON.stringify({
      servers: ids.map((id) => ({
        id,
        name: id,
        deviceId: id,
        secret: "test",
        host: id,
        port: 7420,
      })),
    }),
  );
  const routes = new Set(["a:b"]);
  const grants: string[] = [];
  const online = new Set(["a", "b"]);
  let blocked = true;
  function create() {
    const registry = new ServerRegistry(dir, { open: String, seal: String }, () => "", {
      onChange: vi.fn(),
      onEvent: vi.fn(),
      onPtyData: vi.fn(),
      onPtyExit: vi.fn(),
    });
    for (const id of ids) {
      const connection = registry.get(id);
      vi.spyOn(connection, "isConnected").mockImplementation(() => online.has(id));
      vi.spyOn(connection, "call").mockImplementation(async (method, args) => {
        const [value, direction] = args;
        switch (method) {
          case "fleet.peers":
            return ids.filter((target) => routes.has(id + ":" + target));
          case "fleet.grant":
            grants.push(value + ":" + id);
            return { deviceId: "test", secret: "test" };
          case "fleet.connect": {
            const target = (value as { id: string }).id;
            if (blocked && id === "b" && target === "a") throw new Error("unreachable");
            routes.add(id + ":" + target);
            return;
          }
          case "fleet.disconnect":
            if (direction === "outgoing") routes.delete(id + ":" + value);
            return;
          default:
            throw new Error(method);
        }
      });
      registry.remember(connection);
    }
    return registry;
  }
  let registry = create();
  try {
    await vi.advanceTimersByTimeAsync(61000);
    expect(grants).toEqual([]);
    registry.autoConnect(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(grants).toEqual(["b:a"]);
    expect(routes).toEqual(new Set(["a:b"]));
    blocked = false;
    await vi.advanceTimersByTimeAsync(60000);
    expect(routes.has("b:a")).toBe(true);
    online.add("c");
    registry.remember(registry.get("c"));
    await vi.advanceTimersByTimeAsync(500);
    expect(routes.size).toBe(6);
    await registry.direct("b", "a", "disconnect");
    registry.stopAll();
    registry = create();
    expect(registry.autoConnect()).toBe(true);
    const previous = grants.length;
    await vi.advanceTimersByTimeAsync(61000);
    expect(grants).toHaveLength(previous);
    expect(routes.has("b:a")).toBe(false);
    await registry.direct("b", "a", "connect");
    expect(routes.size).toBe(6);
    registry.autoConnect(false);
    routes.delete("a:b");
    await vi.advanceTimersByTimeAsync(61000);
    expect(routes.size).toBe(5);
  } finally {
    registry.stopAll();
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});
