/**
 * The client end of a connection: calls, server events and PTY streams.
 *
 * Liveness is checked with pings, because a remote server can vanish without a FIN (a
 * laptop lid, a dropped VPN) and TCP alone may not notice for many minutes.
 */

import type { MessageChannel } from "./channel.ts";
import { type ClientMessage, parseServerMessage } from "./messages.ts";

const PING_INTERVAL_MS = 20_000;
const PING_TIMEOUT_MS = 15_000;

/**
 * Drops trailing `undefined` arguments. JSON turns an `undefined` array element into
 * `null`, so an omitted optional parameter would reach the handler as `null`, a value a
 * caller may mean (`server.setRemoteAccess(null)`), instead of being absent.
 */
export function trimOmitted(args: unknown[]): unknown[] {
  let end = args.length;
  while (end > 0 && args[end - 1] === undefined) {
    end -= 1;
  }
  return end === args.length ? args : args.slice(0, end);
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };

export interface RpcClientHandlers {
  onEvent(event: unknown): void;
  onPtyData(session: string, data: string): void;
  onPtyExit(session: string, code: number): void;
  onClose(error: Error | null): void;
}

export class RpcClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private pingTimer: NodeJS.Timeout | null = null;
  private pongDeadline: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(
    private readonly channel: MessageChannel,
    private readonly handlers: RpcClientHandlers,
    options: { heartbeat: boolean },
  ) {
    channel.onMessage((raw) => this.receive(raw));
    channel.onClose((error) => this.shutdown(error));
    if (options.heartbeat) {
      this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
    }
  }

  call(method: string, args: unknown[]): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new Error("Not connected to the server."));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { reject, resolve });
      try {
        this.send({ args: trimOmitted(args), id, method, t: "call" });
      } catch (error) {
        this.pending.delete(id);
        reject(error as Error);
      }
    });
  }

  ptySubscribe(session: string): void {
    this.send({ session, t: "pty.subscribe" });
  }

  ptyUnsubscribe(session: string): void {
    this.send({ session, t: "pty.unsubscribe" });
  }

  ptyWrite(session: string, data: string): void {
    this.send({ data, session, t: "pty.write" });
  }

  ptyResize(session: string, cols: number, rows: number): void {
    this.send({ cols, rows, session, t: "pty.resize" });
  }

  close(): void {
    this.channel.close();
  }

  isOpen(): boolean {
    return !this.closed;
  }

  private send(message: ClientMessage): void {
    this.channel.send(message);
  }

  private ping(): void {
    if (this.pongDeadline !== null) {
      return;
    }
    this.pongDeadline = setTimeout(() => {
      this.channel.close(new Error("The server stopped responding."));
    }, PING_TIMEOUT_MS);
    this.send({ id: this.nextId++, t: "ping" });
  }

  private receive(raw: unknown): void {
    const message = parseServerMessage(raw);
    if (message === null) {
      this.channel.close(new Error("The server sent a malformed message."));
      return;
    }
    switch (message.t) {
      case "reply": {
        const pending = this.pending.get(message.id);
        if (pending === undefined) {
          return;
        }
        this.pending.delete(message.id);
        if (message.ok) {
          pending.resolve(message.value);
        } else {
          pending.reject(new Error(message.error));
        }
        return;
      }
      case "event": {
        this.handlers.onEvent(message.event);
        return;
      }
      case "pty.data": {
        this.handlers.onPtyData(message.session, message.data);
        return;
      }
      case "pty.exit": {
        this.handlers.onPtyExit(message.session, message.code);
        return;
      }
      case "pong": {
        if (this.pongDeadline !== null) {
          clearTimeout(this.pongDeadline);
          this.pongDeadline = null;
        }
        return;
      }
    }
  }

  private shutdown(error: Error | null): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
    }
    if (this.pongDeadline !== null) {
      clearTimeout(this.pongDeadline);
    }
    const reason = new Error(error?.message ?? "The connection to the server closed.");
    for (const pending of this.pending.values()) {
      pending.reject(reason);
    }
    this.pending.clear();
    this.handlers.onClose(error);
  }
}
