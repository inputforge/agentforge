/**
 * Every client connected to this server, local or remote.
 *
 * Each connection gets every event, its own PTY subscriptions, and its calls dispatched to
 * the handlers. A client is untrusted input even once authenticated: a method name is
 * checked against the contract before it indexes the handler map.
 */

import type { Duplex } from "node:stream";

import {
  type ServerEvent,
  type ServerHandlers,
  type ServerMethod,
  SERVER_METHOD_NAMES,
} from "@agentforge/common/rpc";
import {
  type MessageConnection,
  notify,
  openRpc,
  type PairingResult,
  serveRequests,
  UnknownMethodError,
  WIRE,
} from "@agentforge/protocol";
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

/** A pairing connection does one thing; one that lingers is dropped. */
const PAIRING_TIMEOUT_MS = 30_000;

class Connection implements PtySink {
  readonly rpc: MessageConnection;

  constructor(
    readonly stream: Duplex,
    /** The paired device behind a remote connection; null for the local socket. */
    readonly deviceId: string | null,
    private readonly handlers: ServerHandlers,
    readonly source: string | null,
  ) {
    this.rpc = openRpc(stream);
    serveRequests(this.rpc, (method, args) => this.call(method, args));
    this.rpc.onNotification((method, params) => {
      if (this.source) return;
      this.receive(method, Array.isArray(params) ? params : []);
    });
  }

  send(method: string, args: unknown[]): void {
    notify(this.rpc, method, args);
  }

  data(sessionId: string, data: string): void {
    this.send(WIRE.ptyData, [sessionId, data]);
  }

  exit(sessionId: string, exitCode: number): void {
    this.send(WIRE.ptyExit, [sessionId, exitCode]);
  }

  close(): void {
    this.stream.destroy();
  }

  private async call(method: string, args: unknown[]): Promise<unknown> {
    if (method === WIRE.ping) {
      return null;
    }
    if (this.deviceId !== null && method === "projects.prepare")
      throw new UnknownMethodError(method);
    if (this.source && method !== "projects.list" && method !== "fleet.worker")
      throw new UnknownMethodError(method);
    if (method === "fleet.worker")
      return this.handlers["fleet.worker"](args[0], this.source ?? undefined);
    if (!METHODS.has(method)) {
      throw new UnknownMethodError(method);
    }
    try {
      const handler = this.handlers[method as ServerMethod] as (...a: unknown[]) => unknown;
      return await handler(...args);
    } catch (error) {
      log.error(`${method} failed`, errorMeta(error));
      throw error;
    }
  }

  private receive(method: string, args: unknown[]): void {
    const [session, ...rest] = args;
    if (typeof session !== "string") {
      return;
    }
    switch (method) {
      case WIRE.ptySubscribe: {
        subscribeShell(session, this);
        return;
      }
      case WIRE.ptyUnsubscribe: {
        unsubscribeShell(session, this);
        return;
      }
      case WIRE.ptyWrite: {
        if (typeof rest[0] === "string") {
          writeShell(session, rest[0]);
        }
        return;
      }
      case WIRE.ptyResize: {
        if (typeof rest[0] === "number" && typeof rest[1] === "number") {
          resizeShell(session, rest[0], rest[1]);
        }
        return;
      }
    }
  }
}

export class ConnectionHub {
  private readonly connections = new Set<Connection>();
  private readonly pairing = new Set<Duplex>();
  private handlers: ServerHandlers | null = null;
  /** Shutting down: nobody is left to tell about devices leaving. */
  private closing = false;

  constructor(private readonly onDevicesChanged: () => void) {}

  /** Set once the backend is up; connections are refused until then. */
  attach(handlers: ServerHandlers): void {
    this.handlers = handlers;
  }

  accept(stream: Duplex, deviceId: string | null, source: string | null = null): void {
    if (this.handlers === null || this.closing) {
      stream.destroy();
      return;
    }
    const connection = new Connection(stream, deviceId, this.handlers, source);
    this.connections.add(connection);
    log.info("client connected", { device: deviceId ?? "local" });
    let failure: Error | null = null;
    stream.once("error", (error: Error) => {
      failure = error;
    });
    stream.once("close", () => {
      this.connections.delete(connection);
      unsubscribeAllShells(connection);
      log.info("client disconnected", {
        device: deviceId ?? "local",
        ...(failure ? { reason: failure.message } : {}),
      });
      if (deviceId !== null && !this.closing) {
        this.onDevicesChanged();
      }
    });
    if (deviceId !== null) {
      this.onDevicesChanged();
    }
  }

  /**
   * A connection made with a pairing link. It may only finish pairing: `complete` turns
   * the link into the device's own credentials, and the client reconnects with those.
   */
  acceptPairing(
    stream: Duplex,
    complete: (name: unknown, previous: unknown) => PairingResult,
  ): void {
    this.pairing.add(stream);
    const timer = setTimeout(() => stream.destroy(), PAIRING_TIMEOUT_MS);
    stream.once("close", () => {
      clearTimeout(timer);
      this.pairing.delete(stream);
    });
    const rpc = openRpc(stream);
    serveRequests(rpc, (method, args) => {
      if (method !== WIRE.pairComplete) {
        throw new UnknownMethodError(method);
      }
      return complete(args[0], args[1]);
    });
  }

  broadcast(event: ServerEvent): void {
    for (const connection of this.connections) {
      if (!connection.source) connection.send(WIRE.event, [event]);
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
        connection.close();
      }
    }
    if (deviceId === undefined) {
      for (const stream of this.pairing) {
        stream.destroy();
      }
    }
  }

  closeAll(): void {
    this.closing = true;
    for (const connection of this.connections) {
      connection.close();
    }
    for (const stream of this.pairing) {
      stream.destroy();
    }
  }
}
