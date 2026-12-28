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
  private automatic = false;
  private excluded = new Set<string>();
  private discoveryTimer?: NodeJS.Timeout;
  private readonly linking = new Map<string, Promise<boolean>>();
  private stopped = false;

  constructor(
    userData: string,
    private readonly secrets: SecretBox,
    socketPath: () => string,
    private readonly listener: ConnectionListener,
    private readonly routeConnected?: (source: string, target: string) => void,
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

  autoConnect(enabled?: boolean): boolean {
    if (enabled === undefined) return this.automatic;
    if (typeof enabled !== "boolean") throw new Error("Expected a boolean.");
    this.automatic = enabled;
    this.save();
    clearTimeout(this.discoveryTimer);
    this.scheduleDiscovery();
    return enabled;
  }

  private scheduleDiscovery(delay = 300) {
    if (!this.automatic || this.stopped) return;
    clearTimeout(this.discoveryTimer);
    this.discoveryTimer = setTimeout(() => {
      this.scheduleDiscovery(60000);
      const online = [...this.remotes.values()].filter((c) => c.isConnected());
      if (online.length < 2) return;
      for (const source of online) {
        void this.discoverFrom(source, online).catch((error: Error) =>
          log.warn("Fleet discovery failed", { source: source.id, error: error.message }),
        );
      }
    }, delay);
  }

  private async discoverFrom(source: ServerConnection, online: ServerConnection[]) {
    const peers = await source.call("fleet.peers", []);
    if (!Array.isArray(peers)) return;
    for (const target of online) {
      const key = source.id + ":" + target.id;
      if (
        !this.automatic ||
        this.stopped ||
        this.remotes.get(source.id) !== source ||
        !source.isConnected()
      )
        return;
      if (
        source === target ||
        this.remotes.get(target.id) !== target ||
        !target.isConnected() ||
        peers.includes(target.id) ||
        this.excluded.has(key) ||
        this.linking.has(key)
      )
        continue;
      void this.link(source.id, target.id, true).catch((error: Error) =>
        log.warn("Direct fleet route unavailable", { route: key, error: error.message }),
      );
    }
  }

  private link(a: string, b: string, automatic: boolean) {
    const key = a + ":" + b;
    const existing = this.linking.get(key);
    if (existing) return existing;
    const pending = this.configure(a, b, "connect", automatic).finally(() =>
      this.linking.delete(key),
    );
    this.linking.set(key, pending);
    return pending;
  }

  async direct(a: string, b: string, action: "status" | "connect" | "disconnect") {
    if (action === "status") return this.configure(a, b, action);
    if (action !== "connect" && action !== "disconnect")
      throw new Error("Invalid fleet operation.");
    if (!this.remotes.has(a) || !this.remotes.has(b) || a === b)
      throw new Error("Choose two paired remote servers.");
    const key = a + ":" + b;
    if (action === "connect") {
      this.excluded.delete(key);
      this.save();
      return this.link(a, b, false);
    }
    this.excluded.add(key);
    this.save();
    await this.linking.get(key)?.catch(() => {});
    return this.configure(a, b, action);
  }

  private async configure(
    a: string,
    b: string,
    action: "status" | "connect" | "disconnect",
    automatic = false,
  ): Promise<boolean> {
    const left = this.stored.find((s) => s.id === a);
    const right = this.stored.find((s) => s.id === b);
    if (!left || !right || a === b) throw new Error("Choose two paired remote servers.");
    const disconnect = async () => {
      await Promise.all([
        this.get(a).call("fleet.disconnect", [b, "outgoing"]),
        this.get(b).call("fleet.disconnect", [a, "incoming"]),
      ]);
    };
    if (action === "disconnect") {
      await disconnect();
      return false;
    }
    const has = async (source: StoredServer, target: StoredServer) => {
      const peers = await this.get(source.id).call("fleet.peers", []);
      return Array.isArray(peers) && peers.includes(target.id);
    };
    if (action === "status") return has(left, right);
    if (action !== "connect") throw new Error("Invalid fleet operation.");
    const link = async (source: StoredServer, target: StoredServer) => {
      const { deviceId, secret } = (await this.get(target.id).call("fleet.grant", [
        source.id,
        source.name,
      ])) as { deviceId: string; secret: string };
      const { id, name, host, port } = target;
      await this.get(source.id).call("fleet.connect", [{ id, name, host, port, deviceId, secret }]);
    };
    try {
      await link(left, right);
      if (
        automatic &&
        (!this.automatic ||
          this.excluded.has(a + ":" + b) ||
          !this.stored.includes(left) ||
          !this.stored.includes(right))
      ) {
        await disconnect();
        return false;
      }

      this.routeConnected?.(a, b);
      return true;
    } catch (error) {
      await disconnect().catch(() => {});
      throw error;
    }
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
    if (connection.kind === "remote" && connection.isConnected()) this.scheduleDiscovery();
    const stored = this.stored.find((entry) => entry.id === connection.id);
    if (stored && stored.name !== connection.name) {
      stored.name = connection.name;
      this.save();
    }
  }

  stopAll(): void {
    this.stopped = true;
    clearTimeout(this.discoveryTimer);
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
      const parsed = JSON.parse(readFileSync(this.storePath, "utf8")) as {
        servers?: unknown;
        autoConnect?: unknown;
        excluded?: unknown;
      };
      this.automatic = parsed.autoConnect === true;
      if (Array.isArray(parsed.excluded))
        this.excluded = new Set(
          parsed.excluded.filter((key): key is string => typeof key === "string"),
        );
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
    writePrivateFile(
      this.storePath,
      `${JSON.stringify({ servers: this.stored, autoConnect: this.automatic, excluded: [...this.excluded] }, null, 2)}\n`,
    );
  }
}
