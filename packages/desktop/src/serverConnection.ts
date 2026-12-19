/**
 * One server, as main sees it: a connection that reconnects, plus the PTY sessions the
 * renderer has open on it.
 */

import type { ServerEntry, ServerStatus } from "@agentforge/common/ipc";
import type { ServerEvent, ServerInfo } from "@agentforge/common/rpc";
import type { Duplex } from "node:stream";

import { RpcClient } from "@agentforge/protocol";
import { createLogger } from "./logger.ts";

const log = createLogger("server-connection");

const MAX_RETRY_DELAY_MS = 30_000;
/** Resets a terminal before a resubscribe replays its scrollback, so nothing shows twice. */
const TERMINAL_RESET = "\x1bc";

export interface ConnectionListener {
  onChange(connection: ServerConnection): void;
  onEvent(serverId: string, event: ServerEvent): void;
  onPtyData(serverId: string, sessionId: string, data: string): void;
  onPtyExit(serverId: string, sessionId: string, code: number): void;
}

export interface ServerConnectionOptions {
  id: string;
  name: string;
  kind: "local" | "remote";
  address: string | null;
  open: () => Promise<Duplex>;
  listener: ConnectionListener;
}

export class ServerConnection {
  readonly id: string;
  readonly kind: "local" | "remote";
  readonly address: string | null;
  name: string;
  private status: ServerStatus = "connecting";
  private error: string | null = null;
  private rpc: RpcClient | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private attempt = 0;
  private stopped = false;
  /** Sessions the renderer is attached to, by refcount: resubscribed after a reconnect. */
  private readonly ptySessions = new Map<string, number>();
  private readonly open: () => Promise<Duplex>;
  private readonly listener: ConnectionListener;

  constructor(options: ServerConnectionOptions) {
    this.id = options.id;
    this.name = options.name;
    this.kind = options.kind;
    this.address = options.address;
    this.open = options.open;
    this.listener = options.listener;
  }

  entry(): ServerEntry {
    return {
      address: this.address,
      error: this.error,
      id: this.id,
      kind: this.kind,
      name: this.name,
      status: this.status,
    };
  }

  isConnected(): boolean {
    return this.status === "connected";
  }

  /** Connects now, abandoning any scheduled retry. */
  connect(): void {
    if (this.stopped || this.status === "connected") {
      return;
    }
    this.clearRetry();
    this.setStatus("connecting", null);
    this.open().then(
      (stream) => this.adopt(stream),
      (error: unknown) =>
        this.disconnected(error instanceof Error ? error : new Error(String(error))),
    );
  }

  private adopt(stream: Duplex): void {
    if (this.stopped) {
      stream.destroy();
      return;
    }
    this.rpc?.close();
    const rpc = new RpcClient(
      stream,
      {
        onClose: (error) => {
          if (this.rpc === rpc) {
            this.rpc = null;
            this.disconnected(error ?? new Error("The connection closed."));
          }
        },
        onEvent: (event) => this.receiveEvent(event as ServerEvent),
        onPtyData: (session, data) => this.listener.onPtyData(this.id, session, data),
        onPtyExit: (session, code) => {
          // The pane stays open to show the final output. Reconnecting must not reset it.
          this.ptySessions.delete(session);
          this.listener.onPtyExit(this.id, session, code);
        },
      },
      // The local socket cannot silently vanish the way a network path can.
      { heartbeat: this.kind === "remote" },
    );
    this.rpc = rpc;
    this.attempt = 0;
    for (const sessionId of this.ptySessions.keys()) {
      this.listener.onPtyData(this.id, sessionId, TERMINAL_RESET);
      rpc.ptySubscribe(sessionId);
    }
    this.setStatus("connected", null);
    // The server owns its name; refresh it on every connect.
    this.call("server.info", []).then(
      (info) => this.rename((info as ServerInfo).name),
      (error: unknown) => log.warn("could not read server info", { error, server: this.id }),
    );
  }

  call(method: string, args: unknown[]): Promise<unknown> {
    if (this.rpc === null) {
      return Promise.reject(new Error(`${this.name} is not connected.`));
    }
    return this.rpc.call(method, args);
  }

  ptySubscribe(sessionId: string): void {
    this.ptySessions.set(sessionId, (this.ptySessions.get(sessionId) ?? 0) + 1);
    this.rpc?.ptySubscribe(sessionId);
  }

  ptyUnsubscribe(sessionId: string): void {
    const count = (this.ptySessions.get(sessionId) ?? 0) - 1;
    if (count > 0) {
      this.ptySessions.set(sessionId, count);
      return;
    }
    this.ptySessions.delete(sessionId);
    this.rpc?.ptyUnsubscribe(sessionId);
  }

  ptyWrite(sessionId: string, data: string): void {
    this.rpc?.ptyWrite(sessionId, data);
  }

  ptyResize(sessionId: string, cols: number, rows: number): void {
    this.rpc?.ptyResize(sessionId, cols, rows);
  }

  stop(): void {
    this.stopped = true;
    this.clearRetry();
    this.rpc?.close();
    this.rpc = null;
  }

  private receiveEvent(event: ServerEvent): void {
    if (event.type === "server-updated") {
      this.rename(event.info.name);
    }
    this.listener.onEvent(this.id, event);
  }

  private rename(name: string): void {
    if (name !== this.name) {
      this.name = name;
      this.listener.onChange(this);
    }
  }

  private disconnected(error: Error): void {
    if (this.stopped) {
      return;
    }
    log.warn("disconnected", { reason: error.message, server: this.id });
    this.setStatus("disconnected", error.message);
    const delay = Math.min(MAX_RETRY_DELAY_MS, 1000 * 2 ** this.attempt);
    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private setStatus(status: ServerStatus, error: string | null): void {
    if (status === this.status && error === this.error) {
      return;
    }
    this.status = status;
    this.error = error;
    this.listener.onChange(this);
  }
}
