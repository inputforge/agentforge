/**
 * Backend entry point for Electron's main process.
 *
 * This module owns the whole backend lifecycle and is deliberately Electron-agnostic:
 * nothing under `packages/server/src/` imports `electron`. Main injects `send` (the only push
 * path to the renderer), `dataDir` (where the app-scoped database lives — a packaged
 * app's cwd is `/`, so `process.cwd()` is never usable) and `pickDirectory` (the OS
 * folder picker, for adding projects).
 */

import type { IpcHandlers } from "@agentforge/common/ipc";
import type { PromptAttachment } from "@agentforge/common/types";
import { initDb, threadStmts } from "./db/index.ts";
import {
  broadcastNotification,
  createHandlers,
  initBroadcast,
  killAllShellSessions,
  resetBroadcast,
  resizeShell,
  type SendFn,
  subscribeShell,
  unsubscribeShell,
  writeShell,
} from "./ipc/index.ts";
import { logger } from "./lib/logger.ts";
import { createAgentforgeTools } from "./services/agentforgeTools.ts";
import { gitWatcher } from "./services/GitWatcher.ts";
import { ProjectService } from "./services/ProjectService.ts";
import { ThreadService } from "./services/ThreadService.ts";
import { threadSessions } from "./services/ThreadSessionManager.ts";

/** Total budget for tearing down every PTY and agent — Electron must not wait on a hung agent. */
const SHUTDOWN_BUDGET_MS = 5000;

const log = logger.child("bootstrap");

export interface BackendBridge {
  handlers: IpcHandlers;
  pty: {
    /** Begins forwarding output; replays scrollback first. */
    subscribe(sessionId: string): void;
    unsubscribe(sessionId: string): void;
    write(sessionId: string, data: string): void;
    resize(sessionId: string, cols: number, rows: number): void;
  };
  shutdown(): Promise<void>;
}

export interface StartBackendOptions {
  /** Directory holding `agentforge.db`. */
  dataDir: string;
  send: SendFn;
  pickDirectory: () => Promise<string | null>;
  pickAttachments: () => Promise<PromptAttachment[]>;
}

/**
 * Agents are started on demand, so boot starts none. It only watches live threads for diffs
 * and settles threads whose turn the last shutdown cut off.
 */
function restoreThreads(): void {
  for (const thread of threadStmts.listRunning()) {
    threadSessions.recoverInterrupted(thread);
  }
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

export async function startBackend(opts: StartBackendOptions): Promise<BackendBridge> {
  // Attach the renderer first so startup broadcasts are delivered.
  initBroadcast(opts.send);

  const threads = new ThreadService(broadcastNotification);
  const projects = new ProjectService(broadcastNotification);
  threadSessions.provideTools((thread) => createAgentforgeTools(thread, threads));

  initDb(opts.dataDir);
  gitWatcher.init(broadcastNotification);
  projects.watchAll();
  restoreThreads();

  log.info("backend started", { dataDir: opts.dataDir });

  let shutdownPromise: Promise<void> | null = null;

  return {
    handlers: createHandlers({
      pickAttachments: opts.pickAttachments,
      pickDirectory: opts.pickDirectory,
      projects,
      threads,
    }),
    pty: {
      resize: resizeShell,
      subscribe: subscribeShell,
      unsubscribe: unsubscribeShell,
      write: writeShell,
    },
    shutdown: () => {
      shutdownPromise ??= teardown();
      return shutdownPromise;
    },
  };
}
