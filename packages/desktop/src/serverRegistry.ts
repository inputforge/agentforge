/**
 * Every server this app talks to: the local one it supervises, and the remote ones it has
 * paired with (kept in `servers.json`, keyed by the server's key fingerprint).
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { LOCAL_SERVER_ID, type ServerEntry } from "@agentforge/common/ipc";
import type { ServerInfo } from "@agentforge/common/rpc";
import {
  connectLocal,
  connectSecure,
  decodeKey,
  encodeKey,
  fingerprint,
  type Identity,
  pairSecure,
  parsePairingLink,
} from "@agentforge/protocol";
import { createLogger } from "./logger.ts";
import { type ConnectionListener, ServerConnection } from "./serverConnection.ts";

const log = createLogger("servers");

interface StoredServer {
  id: string;
  name: string;
  host: string;
  port: number;
  publicKey: string;
}

const formatAddress = (host: string, port: number) =>
  host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;

export class ServerRegistry {
  private readonly local: ServerConnection;
  private readonly remotes = new Map<string, ServerConnection>();
  private stored: StoredServer[];
  private readonly storePath: string;

  constructor(
    userData: string,
    private readonly identity: Identity,
    socketPath: () => string,
    private readonly listener: ConnectionListener,
  ) {
    this.storePath = join(userData, "servers.json");
    this.local = new ServerConnection({
      address: null,
      id: LOCAL_SERVER_ID,
      kind: "local",
      listener,
      name: hostname(),
      open: () => connectLocal(socketPath()),
    });
    this.stored = this.load();
    for (const server of this.stored) {
      this.addRemote(server);
    }
  }

  get localServer(): ServerConnection {
    return this.local;
  }

  /** Starts connecting to every remote server; the local one connects once it is ready. */
  connectRemotes(): void {
    for (const connection of this.remotes.values()) {
      connection.connect();
    }
  }

  list(): ServerEntry[] {
    return [this.local, ...this.remotes.values()].map((connection) => connection.entry());
  }

  connected(): ServerConnection[] {
    return [this.local, ...this.remotes.values()].filter((connection) => connection.isConnected());
  }

  get(id: string): ServerConnection {
    const connection = id === LOCAL_SERVER_ID ? this.local : this.remotes.get(id);
    if (connection === undefined) {
      throw new Error("That server is no longer configured.");
    }
    return connection;
  }

  async pair(text: string): Promise<ServerEntry> {
    const link = parsePairingLink(text);
    const id = fingerprint(link.serverKey);
    // Checked before the handshake, which would spend the one-time token. Pairing with
    // the local server would list every project and thread twice.
    const local = (await this.local.call("server.info", []).catch(() => null)) as ServerInfo | null;
    if (local?.id === id) {
      throw new Error("That link is for the server on this computer, which is already connected.");
    }
    const channel = await pairSecure({
      deviceName: hostname(),
      host: link.host,
      identity: this.identity,
      port: link.port,
      serverKey: link.serverKey,
      token: link.token,
    });

    const server: StoredServer = {
      host: link.host,
      id,
      name: formatAddress(link.host, link.port),
      port: link.port,
      publicKey: encodeKey(link.serverKey),
    };
    // Pairing again with a server it already knows updates its address.
    this.remotes.get(id)?.stop();
    this.stored = [...this.stored.filter((entry) => entry.id !== id), server];
    this.save();

    const connection = this.addRemote(server);
    connection.adopt(channel);
    // adopt() asks for the server's name; replies come in order, so once this one lands the
    // entry carries that name instead of the address it was stored under.
    await connection.call("server.info", []).catch(() => null);
    log.info("paired with a server", { address: connection.address, id });
    return connection.entry();
  }

  remove(id: string): void {
    const connection = this.remotes.get(id);
    if (connection === undefined) {
      throw new Error(
        id === LOCAL_SERVER_ID ? "The local server cannot be removed." : "Unknown server.",
      );
    }
    connection.stop();
    this.remotes.delete(id);
    this.stored = this.stored.filter((entry) => entry.id !== id);
    this.save();
  }

  /** Keeps the last known name, so an offline server is still recognisable. */
  remember(connection: ServerConnection): void {
    const stored = this.stored.find((entry) => entry.id === connection.id);
    if (stored && stored.name !== connection.name) {
      stored.name = connection.name;
      this.save();
    }
  }

  stopAll(): void {
    this.local.stop();
    for (const connection of this.remotes.values()) {
      connection.stop();
    }
  }

  private addRemote(server: StoredServer): ServerConnection {
    const serverKey = decodeKey(server.publicKey);
    const connection = new ServerConnection({
      address: formatAddress(server.host, server.port),
      id: server.id,
      kind: "remote",
      listener: this.listener,
      name: server.name,
      open: () =>
        connectSecure({ host: server.host, identity: this.identity, port: server.port, serverKey }),
    });
    this.remotes.set(server.id, connection);
    return connection;
  }

  private load(): StoredServer[] {
    try {
      const parsed = JSON.parse(readFileSync(this.storePath, "utf8")) as { servers?: unknown };
      return Array.isArray(parsed.servers) ? (parsed.servers as StoredServer[]) : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        log.error(`could not read ${this.storePath}; starting with no remote servers`, error);
      }
      return [];
    }
  }

  private save(): void {
    const temp = `${this.storePath}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify({ servers: this.stored }, null, 2)}\n`, { mode: 0o600 });
    renameSync(temp, this.storePath);
  }
}
