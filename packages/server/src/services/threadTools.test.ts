import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ServerHandlers } from "@agentforge/common/rpc";
import type { AgentType, Thread } from "@agentforge/common/types";
import { remoteJobs, threadStmts } from "../db/index.ts";
import { createAgentforgeTools } from "./agentforgeTools.ts";
import { ThreadService } from "./ThreadService.ts";
import { threadSessions, type AgentTools } from "./ThreadSessionManager.ts";

const servers: AgentTools[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(remoteJobs, "get").mockReturnValue(undefined);
  vi.spyOn(threadStmts, "get").mockImplementation(
    (id) => ({ id, archivedAt: null, projectId: "project", status: "idle", title: id }) as Thread,
  );
  vi.spyOn(threadStmts, "loadChatState").mockReturnValue(null);
  vi.spyOn(threadSessions, "isBusy").mockImplementation((id) => id === "worker");
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function wait(agentType: AgentType, progressToken?: number | string, timeoutSeconds?: number) {
  const broadcast = vi.fn();
  const server = createAgentforgeTools(
    { ...threadStmts.get("caller")!, agentType },
    new ThreadService(broadcast, "/nonexistent/system"),
    { broadcast, handlers: {} as ServerHandlers },
  );
  servers.push(server);
  const controller = new AbortController();
  const notify = vi.fn(async () => undefined);
  const result = server.handler({
    clientCapabilities: {},
    clientInfo: undefined,
    envelopeMeta: undefined,
    method: "tools/call",
    notify,
    params: {
      _meta: {
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        progressToken,
      },
      arguments: { threadIds: ["worker"], timeoutSeconds },
      name: "wait_for_threads",
    },
    protocolVersion: "2026-07-28",
    requestId: "wait",
    serverId: server.name,
    signal: controller.signal,
  });
  return { controller, notify, result };
}

test("streams progress through MCP-over-ACP past the 300s idle limit and stops on completion", async () => {
  vi.spyOn(threadSessions, "whenIdle").mockImplementation(
    () => new Promise((resolve) => setTimeout(resolve, 315_000)),
  );
  const { notify, result } = wait("claude-code", 0);
  await vi.advanceTimersByTimeAsync(310_000);
  expect(notify).toHaveBeenCalledTimes(10);
  expect(notify).toHaveBeenNthCalledWith(
    1,
    "notifications/progress",
    expect.objectContaining({ progressToken: 0, progress: 30, total: 600 }),
  );
  expect(notify).toHaveBeenLastCalledWith(
    "notifications/progress",
    expect.objectContaining({ progressToken: 0, progress: 300 }),
  );
  vi.mocked(threadSessions.isBusy).mockReturnValue(false);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await result).toMatchObject({
    result: { content: [{ text: expect.stringContaining('"finished": true') }] },
  });
  await vi.advanceTimersByTimeAsync(300_000);
  expect(notify).toHaveBeenCalledTimes(10);
});

test.each([
  ["claude-code", undefined, 120],
  ["codex", 3600, 120],
  ["custom", 600, 120],
  ["custom", 10, 10],
] as const)(
  "bounds silent waits for %s and preserves shorter deadlines",
  async (agent, requested, limit) => {
    const { notify, result } = wait(agent, undefined, requested);
    const settled = vi.fn();
    void Promise.resolve(result).then(settled);
    await vi.advanceTimersByTimeAsync(limit * 1000 - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    expect(await result).toMatchObject({
      result: { content: [{ text: expect.stringContaining('"finished": false') }] },
    });
    expect(notify).not.toHaveBeenCalled();
  },
);

test("cancelling a token-bearing wait stops its progress and timeout", async () => {
  const { controller, notify, result } = wait("codex", "job");
  await vi.advanceTimersByTimeAsync(31_000);
  expect(notify).toHaveBeenCalledWith(
    "notifications/progress",
    expect.objectContaining({ progressToken: "job" }),
  );
  controller.abort();
  await expect(result).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
