/**
 * The server on this machine, run as a child process and kept alive.
 *
 * It runs on Electron's own Node (`ELECTRON_RUN_AS_NODE`), from `server.js` beside
 * main.js, with a Node IPC channel: the server reports readiness over it and exits when it
 * closes, so even a crashed app leaves no agents behind. The environment is main's, after
 * `resolveUserPath()`, so agents and git see the user's PATH.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { createLogger } from "./logger.ts";

const log = createLogger("local-server");

const READY_TIMEOUT_MS = 60_000;
/** The server's own teardown budget is 5s; this leaves it room before SIGKILL. */
const STOP_TIMEOUT_MS = 10_000;
const MAX_RESTART_DELAY_MS = 30_000;
/** Kept to explain a server that dies during startup. */
const STDERR_TAIL_LINES = 20;

export interface LocalServerEvents {
  fleet(serverId: string | null, input: unknown): Promise<unknown>;
  /** The server is accepting connections (after the first start, or a restart). */
  onReady(socketPath: string): void;
  /** The server died on its own; a restart is scheduled. */
  onCrash(reason: string): void;
}

export class LocalServer {
  private child: ChildProcess | null = null;
  private stopping = false;
  private restartTimer: NodeJS.Timeout | null = null;
  private restarts = 0;
  private stderrTail: string[] = [];

  constructor(
    private readonly dataDir: string,
    private readonly events: LocalServerEvents,
  ) {}

  /** Resolves once the server is ready; rejects if it exits first. */
  start(): Promise<string> {
    this.stderrTail = [];
    const child = spawn(
      process.execPath,
      [join(import.meta.dirname, "server.js"), "serve", "--data-dir", this.dataDir],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    this.child = child;

    child.on(
      "message",
      (msg: { type?: string; id: string; serverId: string | null; input: unknown }) => {
        if (msg?.type !== "fleet") return;
        const reply = (payload: object) => {
          if (child.connected)
            child.send({ type: "fleet-result", id: msg.id, ...payload }, () => {});
        };
        void this.events.fleet(msg.serverId, msg.input).then(
          (value) => reply({ value }),
          (error: Error) => reply({ error: error.message }),
        );
      },
    );
    createInterface({ input: child.stdout! }).on("line", (line) => log.info(line));
    createInterface({ input: child.stderr! }).on("line", (line) => {
      log.warn(line);
      this.stderrTail.push(line);
      if (this.stderrTail.length > STDERR_TAIL_LINES) {
        this.stderrTail.shift();
      }
    });

    return new Promise((resolve, reject) => {
      let ready = false;
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("The AgentForge server did not start within a minute."));
      }, READY_TIMEOUT_MS);

      child.on("message", (message: { type?: string; socketPath?: string }) => {
        if (message?.type !== "ready" || typeof message.socketPath !== "string" || ready) {
          return;
        }
        ready = true;
        clearTimeout(timer);
        this.restarts = 0;
        log.info("server ready", { pid: child.pid, socket: message.socketPath });
        resolve(message.socketPath);
        this.events.onReady(message.socketPath);
      });

      child.on("exit", (code, signal) => {
        clearTimeout(timer);
        if (this.child === child) {
          this.child = null;
        }
        const reason = this.describeExit(code, signal);
        if (!ready) {
          reject(new Error(reason));
          return;
        }
        if (this.stopping) {
          return;
        }
        log.error(`server died: ${reason}`);
        this.events.onCrash(reason);
        this.scheduleRestart();
      });
    });
  }

  private describeExit(code: number | null, signal: NodeJS.Signals | null): string {
    const how = signal ? `was killed by ${signal}` : `exited with code ${code}`;
    const tail = this.stderrTail.join("\n").trim();
    return tail ? `The server ${how}:\n${tail}` : `The server ${how}.`;
  }

  private scheduleRestart(): void {
    const delay = Math.min(MAX_RESTART_DELAY_MS, 1000 * 2 ** this.restarts);
    this.restarts += 1;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start().catch((error: unknown) => {
        log.error("server restart failed:", error);
        this.events.onCrash(error instanceof Error ? error.message : String(error));
        if (!this.stopping) {
          this.scheduleRestart();
        }
      });
    }, delay);
  }

  /** Stops the server and waits for its agents to be torn down. */
  stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
    }
    const child = this.child;
    if (child === null || child.exitCode !== null) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        log.warn("server did not stop in time; killing it");
        child.kill("SIGKILL");
      }, STOP_TIMEOUT_MS);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      // Closing the IPC channel asks for a graceful stop on every platform; SIGTERM on
      // Windows would kill outright.
      if (child.connected) {
        child.disconnect();
      } else {
        child.kill("SIGTERM");
      }
    });
  }
}
