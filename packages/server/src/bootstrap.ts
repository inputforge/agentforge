/**
 * The backend's lifecycle: database, git watchers, agent sessions and the handlers that
 * expose them.
 *
 * Knows nothing about connections: `server.ts` owns the sockets and installs the broadcast
 * sink before calling this. `dataDir` is explicit because a packaged app's cwd is `/`.
 */

import { join } from "node:path";

import type { ServerHandlers } from "@agentforge/common/rpc";
import { delegationStmts, initDb, threadStmts } from "./db/index.ts";
import {
  broadcastNotification,
  createHandlers,
  killAllShellSessions,
  resetBroadcast,
  type ServerControl,
} from "./api/index.ts";
import { logger } from "./lib/logger.ts";
import { createAgentforgeTools } from "./services/agentforgeTools.ts";
import { gitWatcher } from "./services/GitWatcher.ts";
import { ProjectService } from "./services/ProjectService.ts";
import { ThreadService } from "./services/ThreadService.ts";
import { threadSessions } from "./services/ThreadSessionManager.ts";

/** Total budget for tearing down every PTY and agent: a quit must not wait on a hung agent. */
const SHUTDOWN_BUDGET_MS = 5000;

const log = logger.child("bootstrap");

export interface Backend {
  handlers: ServerHandlers;
  shutdown(): Promise<void>;
}

export interface StartBackendOptions {
  /** Directory holding `agentforge.db`. */
  dataDir: string;
  server: ServerControl;
}

/**
 * Agents are started on demand, so boot starts none. It only watches live threads for diffs
 * and settles threads whose turn the last shutdown cut off.
 */
function restoreThreads(): void {
  // Recover in-flight chat state before retiring disposable sessions, which
  // removes them from the live thread list.
  for (const thread of threadStmts.listRunning()) {
    threadSessions.recoverInterrupted(thread);
  }
  delegationStmts.recover();
  for (const thread of threadStmts.list()) {
    gitWatcher.watchThread(thread);
  }
}

async function teardown(): Promise<void> {
  log.info("shutting down backend");

  // Stop generating events before tearing down what produces them.
  gitWatcher.stop();
  killAllShellSessions();

  const live = threadSessions.liveThreadIds().length;
  // One shared budget for all agents, never a timeout per agent.
  await threadSessions.shutdown(SHUTDOWN_BUDGET_MS);

  resetBroadcast();
  log.info("backend shutdown complete", { agents: live });
}

export async function startBackend(opts: StartBackendOptions): Promise<Backend> {
  const threads = new ThreadService(broadcastNotification, join(opts.dataDir, "system"));
  const projects = new ProjectService(broadcastNotification);
  const handlers = createHandlers({ projects, server: opts.server, threads });
  threadSessions.provideTools((thread) =>
    createAgentforgeTools(thread, threads, { broadcast: broadcastNotification, handlers }),
  );

  initDb(opts.dataDir);
  gitWatcher.init(broadcastNotification);
  projects.watchAll();
  restoreThreads();
  threads.wakeSnoozed();

  log.info("backend started", { dataDir: opts.dataDir });

  let shutdownPromise: Promise<void> | null = null;

  return {
    handlers,
    shutdown: () => {
      threads.stopWaking();
      shutdownPromise ??= teardown();
      return shutdownPromise;
    },
  };
}
