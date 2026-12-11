/**
 * Every client connected to this server, local or remote.
 *
 * Each connection gets every event, its own PTY subscriptions, and its calls dispatched to
 * the handlers. A client is untrusted input even once authenticated: a method name is
 * checked against the contract before it indexes the handler map.
 */

import {
  type ServerEvent,
  type ServerHandlers,
  type ServerMethod,
  SERVER_METHOD_NAMES,
} from "@agentforge/common/rpc";
import { type MessageChannel, parseClientMessage, type ServerMessage } from "@agentforge/protocol";
import { errorMeta, logger } from "../lib/logger.ts";
import {
  type PtySink,
  resizeShell,
  subscribeShell,
  unsubscribeAllShells,
  unsubscribeShell,
  writeShell,
} from "./broadcast.ts";

const log = logger.child("hub");
const METHODS = new Set<string>(SERVER_METHOD_NAMES);

class Connection implements PtySink {
  constructor(
    readonly channel: MessageChannel,
    /** The paired device behind a remote connection; null for the local socket. */
    readonly deviceId: string | null,
    private readonly handlers: ServerHandlers,
  ) {
    channel.onMessage((raw) => this.receive(raw));
  }

  send(message: ServerMessage): void {
    try {
      this.channel.send(message);
    } catch (error) {
      log.warn("could not send to a client", { deviceId: this.deviceId, ...errorMeta(error) });
    }
  }

  data(sessionId: string, data: string): void {
    this.send({ data, session: sessionId, t: "pty.data" });
  }

  exit(sessionId: string, exitCode: number): void {
    this.send({ code: exitCode, session: sessionId, t: "pty.exit" });
  }

  private receive(raw: unknown): void {
    const message = parseClientMessage(raw);
    if (message === null) {
      log.warn("dropping a client that sent a malformed message", { deviceId: this.deviceId });
      this.channel.close();
      return;
    }
    switch (message.t) {
      case "call": {
        void this.call(message.id, message.method, message.args);
        return;
      }
      case "pty.subscribe": {
        subscribeShell(message.session, this);
        return;
      }
      case "pty.unsubscribe": {
        unsubscribeShell(message.session, this);
        return;
      }
      case "pty.write": {
        writeShell(message.session, message.data);
        return;
      }
      case "pty.resize": {
        resizeShell(message.session, message.cols, message.rows);
        return;
      }
      case "ping": {
        this.send({ id: message.id, t: "pong" });
        return;
      }
    }
  }

  private async call(id: number, method: string, args: unknown[]): Promise<void> {
    if (!METHODS.has(method)) {
      this.send({ error: `unknown method: ${method}`, id, ok: false, t: "reply" });
      return;
    }
    try {
      const handler = this.handlers[method as ServerMethod] as (...a: unknown[]) => unknown;
      this.send({ id, ok: true, t: "reply", value: await handler(...args) });
    } catch (error) {
      log.error(`${method} failed`, errorMeta(error));
      this.send({
        error: error instanceof Error ? error.message : String(error),
        id,
        ok: false,
        t: "reply",
      });
    }
  }
}

export class ConnectionHub {
  private readonly connections = new Set<Connection>();
  private handlers: ServerHandlers | null = null;

  constructor(private readonly onDevicesChanged: () => void) {}

  /** Set once the backend is up; connections are refused until then. */
  attach(handlers: ServerHandlers): void {
    this.handlers = handlers;
  }

  accept(channel: MessageChannel, deviceId: string | null): void {
    if (this.handlers === null) {
      channel.close();
      return;
    }
    const connection = new Connection(channel, deviceId, this.handlers);
    this.connections.add(connection);
    log.info("client connected", { device: deviceId ?? "local" });
    channel.onClose((error) => {
      this.connections.delete(connection);
      unsubscribeAllShells(connection);
      log.info("client disconnected", {
        device: deviceId ?? "local",
        ...(error ? { reason: error.message } : {}),
      });
      if (deviceId !== null) {
        this.onDevicesChanged();
      }
    });
    if (deviceId !== null) {
      this.onDevicesChanged();
    }
  }

  broadcast(event: ServerEvent): void {
    for (const connection of this.connections) {
      connection.send({ event, t: "event" });
    }
  }

  isDeviceConnected(deviceId: string): boolean {
    for (const connection of this.connections) {
      if (connection.deviceId === deviceId) {
        return true;
      }
    }
    return false;
  }

  /** Drops a device's connections, or every remote one when `deviceId` is omitted. */
  disconnectDevices(deviceId?: string): void {
    for (const connection of this.connections) {
      if (
        connection.deviceId !== null &&
        (deviceId === undefined || connection.deviceId === deviceId)
      ) {
        connection.channel.close();
      }
    }
  }

  closeAll(): void {
    for (const connection of this.connections) {
      connection.channel.close();
    }
  }
}
