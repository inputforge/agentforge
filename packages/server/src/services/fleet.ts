import { randomUUID } from "node:crypto";
import { z } from "zod";
import { directFleet } from "./directFleet.ts";
import { fleetPeers, remoteJobs, threadStmts } from "../db/index.ts";
import { threadSessions } from "./ThreadSessionManager.ts";

type Route = (serverId: string | null, input: unknown) => Promise<unknown>;
let route: Route | undefined;
export function fleetCall(serverId: string | null, input: unknown): Promise<unknown> {
  if (!route)
    return Promise.reject(new Error("Fleet routing requires a connected AgentForge desktop."));
  return route(serverId, input);
}

const snapshot = z.object({
  status: z.enum(["created", "running", "completed", "failed", "interrupted", "cancelled"]),
  startedAt: z.number().nullable(),
  finishedAt: z.number().nullable(),
  result: z.string().nullable(),
});
export function monitorFleet(send: Route) {
  route = send;
  let stopped = false;
  const checking = new Set<string>();
  function check() {
    for (const job of remoteJobs.pending()) {
      if (checking.has(job.threadId)) continue;
      checking.add(job.threadId);
      void send(job.serverId, { action: "status", threadId: job.threadId })
        .then(async (value) => {
          if (stopped) return;
          const update = snapshot.parse(value);
          if (!remoteJobs.update({ ...job, ...update }) || update.finishedAt === null) return;
          const parent = threadStmts.get(job.parentId);
          if (!parent || parent.archivedAt !== null) return;
          await threadSessions.send(
            parent,
            "[AgentForge remote delegation " +
              update.status +
              "]\n" +
              JSON.stringify({
                serverId: job.serverId,
                threadId: job.threadId,
                result: update.result,
              }),
            undefined,
            { origin: { kind: "app" }, delivery: "queue" },
          );
        })
        .catch(() => {
          // Disconnected machines keep their assignment until the next successful check.
        })
        .finally(() => checking.delete(job.threadId));
    }
  }
  const timer = setInterval(check, 3000);
  return () => {
    stopped = true;
    clearInterval(timer);
    route = undefined;
  };
}

// Only the desktop parent owns the paired connections. Never accept routing requests
// from a TCP peer or pass device credentials to an agent process.
export function connectFleet() {
  if (!process.send) return monitorFleet(directFleet);
  const pending = new Map<string, (error?: string, value?: unknown) => void>();
  const receive = (msg: { type?: string; id: string; error?: string; value?: unknown }) => {
    if (msg?.type === "fleet-result") pending.get(msg.id)?.(msg.error, msg.value);
  };
  process.on("message", receive);
  const desktop: Route = (serverId, input) =>
    new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => finish("Fleet request timed out."), 90000);
      function finish(error?: string, value?: unknown) {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(new Error(error));
        else resolve(value);
      }
      pending.set(id, finish);
      process.send!({ type: "fleet", id, serverId, input }, (err: Error | null) => {
        if (err) finish(err.message);
      });
    });
  const stop = monitorFleet(async (serverId, input) => {
    if (serverId)
      return fleetPeers.get(serverId) ? directFleet(serverId, input) : desktop(serverId, input);
    const [direct, paired] = await Promise.all([directFleet(null, input), desktop(null, input)]);
    const peers = Array.isArray(direct) ? direct : [];
    return [
      ...peers,
      ...(Array.isArray(paired) ? paired : []).filter(
        (p) => !peers.some((d) => d.serverId === p.serverId),
      ),
    ];
  });
  return () => {
    stop();
    process.off("message", receive);
    for (const finish of pending.values()) finish("Desktop disconnected.");
  };
}
