/**
 * The client end of a connection: calls, server events and PTY streams.
 *
 * Liveness is checked with pings, because a remote server can vanish without a FIN (a
 * laptop lid, a dropped VPN) and TCP alone may not notice for many minutes.
 */

import type { Duplex } from "node:stream";
import type { MessageConnection } from "vscode-jsonrpc/node";

import { argsOf, notify, openRpc, request, WIRE } from "./rpc.ts";

const PING_INTERVAL_MS = 20_000;
const PING_TIMEOUT_MS = 15_000;

export interface RpcClientHandlers {
  onEvent(event: unknown): void;
  onPtyData(session: string, data: string): void;
  onPtyExit(session: string, code: number): void;
  onClose(error: Error | null): void;
}

export class RpcClient {
  private readonly connection: MessageConnection;
  private pingTimer: NodeJS.Timeout | null = null;
  private closed = false;
  private closeReason: Error | null = null;

  constructor(
    private readonly stream: Duplex,
    private readonly handlers: RpcClientHandlers,
    options: { heartbeat: boolean },
  ) {
    this.connection = openRpc(stream);
    this.connection.onNotification((method, params) => this.receive(method, argsOf(params)));
    this.connection.onClose(() => this.shutdown());
    stream.once("error", (error: Error) => {
      this.closeReason ??= error;
    });
    if (options.heartbeat) {
      this.pingTimer = setInterval(() => void this.ping(), PING_INTERVAL_MS);
    }
  }

  call(method: string, args: unknown[]): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new Error("Not connected to the server."));
    }
    return request(this.connection, method, args).catch((error: unknown) => {
      // ResponseError carries the handler's message; a closed connection its own.
      throw new Error(error instanceof Error ? error.message : String(error));
    });
  }

  ptySubscribe(session: string): void {
    notify(this.connection, WIRE.ptySubscribe, [session]);
  }

  ptyUnsubscribe(session: string): void {
    notify(this.connection, WIRE.ptyUnsubscribe, [session]);
  }

  ptyWrite(session: string, data: string): void {
    notify(this.connection, WIRE.ptyWrite, [session, data]);
  }

  ptyResize(session: string, cols: number, rows: number): void {
    notify(this.connection, WIRE.ptyResize, [session, cols, rows]);
  }

  close(error?: Error): void {
    this.closeReason ??= error ?? null;
    this.stream.destroy();
  }

  isOpen(): boolean {
    return !this.closed;
  }

  private async ping(): Promise<void> {
    const timer = setTimeout(() => {
      this.close(new Error("The server stopped responding."));
    }, PING_TIMEOUT_MS);
    try {
      await request(this.connection, WIRE.ping, []);
    } catch {
      // A failed ping means the connection is going; its close handler reports why.
    } finally {
      clearTimeout(timer);
    }
  }

  private receive(method: string, args: unknown[]): void {
    switch (method) {
      case WIRE.event: {
        this.handlers.onEvent(args[0]);
        return;
      }
      case WIRE.ptyData: {
        if (typeof args[0] === "string" && typeof args[1] === "string") {
          this.handlers.onPtyData(args[0], args[1]);
        }
        return;
      }
      case WIRE.ptyExit: {
        if (typeof args[0] === "string" && typeof args[1] === "number") {
          this.handlers.onPtyExit(args[0], args[1]);
        }
        return;
      }
    }
  }

  private shutdown(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
    }
    this.connection.dispose();
    this.handlers.onClose(this.closeReason);
  }
}
