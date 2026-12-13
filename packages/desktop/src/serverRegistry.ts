/**
 * Every server this app talks to: the local one it supervises, and the remote ones it has
 * paired with. Remotes are kept in `servers.json` with the device credentials each one
 * issued; the secrets are sealed with the OS keychain when it is available.
 */

import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { LOCAL_SERVER_ID, type ServerEntry } from "@agentforge/common/ipc";
import type { ServerInfo } from "@agentforge/common/rpc";
import {
  connectLocal,
  connectSecure,
  decodeSecret,
  pairDevice,
  parsePairingLink,
  writePrivateFile,
} from "@agentforge/protocol";
import { createLogger } from "./logger.ts";
import { type ConnectionListener, ServerConnection } from "./serverConnection.ts";

const log = createLogger("servers");

/** Encrypts secrets at rest; main backs it with Electron's safeStorage. */
export interface SecretBox {
  seal(secret: string): string;
  open(sealed: string): string;
}

interface StoredServer {
  id: string;
  name: string;
  host: string;
  port: number;
  deviceId: string;
  /** The device secret, sealed by the SecretBox. */
  secret: string;
}

const formatAddress = (host: string, port: number) =>
  host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;

function isStoredServer(value: unknown): value is StoredServer {
  const entry = value as Partial<StoredServer> | null;
  return (
    typeof entry?.id === "string" &&
    typeof entry.name === "string" &&
    typeof entry.host === "string" &&
    typeof entry.port === "number" &&
    typeof entry.deviceId === "string" &&
    typeof entry.secret === "string"
  );
}

export class ServerRegistry {
  private readonly local: ServerConnection;
  private readonly remotes = new Map<string, ServerConnection>();
  private stored: StoredServer[];
  private readonly storePath: string;

  constructor(
    userData: string,
    private readonly secrets: SecretBox,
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
    // Re-pairing at a known address replaces that device instead of adding another. Only a
    // proof of its secret is sent: the server there now may not be the one that issued it.
    const known = this.stored.find((entry) => entry.host === link.host && entry.port === link.port);
    const previous = known === undefined ? null : this.credentials(known);
    const pairing = await pairDevice(link, hostname(), previous);

    // Pairing with the local server would list every project and thread twice.
    const local = (await this.local.call("server.info", []).catch(() => null)) as ServerInfo | null;
    if (local?.id === pairing.serverId) {
      await this.local.call("devices.revoke", [pairing.deviceId]).catch(() => null);
      throw new Error("That link is for the server on this computer, which is already connected.");
    }

    const server: StoredServer = {
      deviceId: pairing.deviceId,
      host: link.host,
      id: pairing.serverId,
      name: pairing.serverName,
      port: link.port,
      secret: this.secrets.seal(pairing.secret),
    };
    for (const replaced of this.stored.filter(
      (entry) => entry.id === server.id || entry === known,
    )) {
      this.remotes.get(replaced.id)?.stop();
      this.remotes.delete(replaced.id);
    }
    this.stored = [
      ...this.stored.filter((entry) => entry.id !== server.id && entry !== known),
      server,
    ];
    this.save();

    const connection = this.addRemote(server);
    connection.connect();
    log.info("paired with a server", { address: connection.address, id: server.id });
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
    const connection = new ServerConnection({
      address: formatAddress(server.host, server.port),
      id: server.id,
      kind: "remote",
      listener: this.listener,
      name: server.name,
      open: async () => {
        const { deviceId, secret } = this.credentials(server);
        return connectSecure({
          host: server.host,
          identity: { deviceId, kind: "device" },
          port: server.port,
          secret,
        });
      },
    });
    this.remotes.set(server.id, connection);
    return connection;
  }

  private credentials(server: StoredServer): { deviceId: string; secret: Buffer } {
    return { deviceId: server.deviceId, secret: decodeSecret(this.secrets.open(server.secret)) };
  }

  private load(): StoredServer[] {
    let entries: unknown[];
    try {
      const parsed = JSON.parse(readFileSync(this.storePath, "utf8")) as { servers?: unknown };
      entries = Array.isArray(parsed.servers) ? parsed.servers : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        log.error(`could not read ${this.storePath}; starting with no remote servers`, error);
      }
      return [];
    }
    const servers = entries.filter(isStoredServer);
    if (servers.length < entries.length) {
      log.warn("forgot servers saved in an older format; pair with them again", {
        dropped: entries.length - servers.length,
      });
    }
    return servers;
  }

  private save(): void {
    writePrivateFile(this.storePath, `${JSON.stringify({ servers: this.stored }, null, 2)}\n`);
  }
}
