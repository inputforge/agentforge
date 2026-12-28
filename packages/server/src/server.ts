/**
 * A running AgentForge server: the backend plus the sockets clients reach it on.
 *
 * - The local socket is always open. Its file mode admits only this user, so what connects
 *   there is trusted the way a terminal is: the desktop app, or the CLI.
 * - The remote listener is open only while remote access is on. It speaks TLS-PSK and admits
 *   only paired devices, plus new devices holding a pairing link.
 */

import { join } from "node:path";
import type { Server, Socket } from "node:net";
import { homedir, hostname } from "node:os";

import type { RemoteAccess, ServerInfo } from "@agentforge/common/rpc";
import {
  listenLocal,
  listenSecure,
  loadOrCreateServerId,
  localSocketPath,
} from "@agentforge/protocol";
import { initBroadcast, broadcastNotification } from "./api/broadcast.ts";
import { ConnectionHub } from "./api/hub.ts";
import { startBackend } from "./bootstrap.ts";
import { closeDb, fleetPeers } from "./db/index.ts";
import { logger } from "./lib/logger.ts";
import { AttachmentStore } from "./services/attachmentStore.ts";
import { DeviceService } from "./services/DeviceService.ts";
import {
  loadServerConfig,
  saveServerConfig,
  type ServerConfig,
  validRemoteAccess,
} from "./services/serverConfig.ts";

const log = logger.child("server");

export interface StartServerOptions {
  dataDir: string;
  version: string;
  /** Overrides the saved remote-access setting for this run only. */
  remoteAccess?: RemoteAccess | null;
}

export interface RunningServer {
  socketPath: string;
  info(): ServerInfo;
  shutdown(): Promise<void>;
}

const openSockets = new WeakMap<Server, Set<Socket>>();

/** Remembers a listener's sockets: `close()` alone waits for every one of them to end. */
function trackSockets(server: Server): Server {
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  openSockets.set(server, sockets);
  return server;
}

/** Stops a listener and drops whatever is still connected to it, half-done handshakes too. */
function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    for (const socket of openSockets.get(server) ?? []) {
      socket.destroy();
    }
  });
}

export async function startServer(options: StartServerOptions): Promise<RunningServer> {
  const { dataDir } = options;
  const serverId = loadOrCreateServerId(join(dataDir, "identity.json"));
  let config: ServerConfig = loadServerConfig(dataDir);
  let remoteAccess =
    options.remoteAccess === undefined ? config.remoteAccess : options.remoteAccess;
  let remoteListener: Server | null = null;

  const hub = new ConnectionHub(() =>
    broadcastNotification({ devices: devices.list(), type: "devices-updated" }),
  );
  const devices = new DeviceService((id) => hub.isDeviceConnected(id));
  const attachments = new AttachmentStore(dataDir);

  const info = (): ServerInfo => ({
    homeDir: homedir(),
    hostname: hostname(),
    id: serverId,
    name: config.name,
    platform: process.platform,
    remoteAccess,
    version: options.version,
  });

  async function openRemoteListener(access: RemoteAccess): Promise<Server> {
    const server = await listenSecure(access, {
      onConnection: (socket, identity) => {
        if (identity.kind === "device") {
          const source = fleetPeers.source(identity.deviceId);
          if (source === undefined) {
            socket.destroy();
            return;
          }
          devices.touch(identity.deviceId);
          hub.accept(socket, identity.deviceId, source);
          return;
        }
        hub.acceptPairing(socket, (name, previous) => {
          const device = devices.completePairing(identity.tokenId, name, previous);
          log.info("device paired", { device: device.deviceId });
          broadcastNotification({ devices: devices.list(), type: "devices-updated" });
          return { ...device, serverId, serverName: config.name };
        });
      },
      onRejected: (error, address) => {
        log.warn("refused a connection", { address, reason: error.message });
      },
      secretFor: (identity) => devices.secretFor(identity),
    });
    log.info("accepting paired devices", { host: access.host, port: access.port });
    return trackSockets(server);
  }

  /**
   * Opens the new listener before closing the old one, so a port taken by something else
   * leaves remote access as it was. On the same port the old one holds it, so it has to
   * go first, and comes back if the new bind fails.
   */
  async function replaceRemoteListener(next: RemoteAccess | null): Promise<Server | null> {
    const previous = remoteListener;
    if (next === null || previous === null || remoteAccess?.port !== next.port) {
      const listener = next === null ? null : await openRemoteListener(next);
      if (previous !== null) {
        await closeServer(previous);
      }
      return listener;
    }
    await closeServer(previous);
    try {
      return await openRemoteListener(next);
    } catch (error) {
      remoteListener = await openRemoteListener(remoteAccess);
      throw error;
    }
  }

  async function setRemoteAccess(access: RemoteAccess | null): Promise<ServerInfo> {
    const next = access === null ? null : validRemoteAccess(access);
    if (next?.host === remoteAccess?.host && next?.port === remoteAccess?.port) {
      return info();
    }
    remoteListener = await replaceRemoteListener(next);
    // Turning access off, or moving it, means no remote session should survive it.
    hub.disconnectDevices();
    remoteAccess = next;
    config = { ...config, remoteAccess: next };
    saveServerConfig(dataDir, config);
    broadcastNotification({ info: info(), type: "server-updated" });
    return info();
  }

  // The broadcast sink must be in place before the backend starts emitting.
  initBroadcast((event) => hub.broadcast(event));
  const backend = await startBackend({
    dataDir,
    server: {
      info,
      inviteDevice: (host) => {
        if (remoteAccess === null) {
          throw new Error("Turn on remote access before pairing a device.");
        }
        return devices.invite(host, remoteAccess.port);
      },
      listDevices: () => devices.list(),
      rename: (name) => {
        if (typeof name !== "string" || !name.trim()) {
          throw new Error("Give the server a name.");
        }
        config = { ...config, name: name.trim() };
        saveServerConfig(dataDir, config);
        broadcastNotification({ info: info(), type: "server-updated" });
        return info();
      },
      revokeDevice: (id) => {
        devices.revoke(id);
        hub.disconnectDevices(id);
        broadcastNotification({ devices: devices.list(), type: "devices-updated" });
      },
      setRemoteAccess,
      uploadAttachment: (name, data) => attachments.upload(name, data),
    },
  });
  hub.attach(backend.handlers);
  void attachments.prune();

  const socketPath = localSocketPath(dataDir);
  let localListener: Server;
  try {
    localListener = trackSockets(
      await listenLocal(socketPath, (channel) => hub.accept(channel, null)),
    );
    if (remoteAccess !== null) {
      remoteListener = await openRemoteListener(remoteAccess);
    }
  } catch (error) {
    await backend.shutdown();
    throw error;
  }

  log.info("server ready", { id: serverId, socket: socketPath });

  let stopping: Promise<void> | null = null;
  return {
    info,
    shutdown: () => {
      stopping ??= (async () => {
        // Refuse new clients, but keep connected ones until agents have stopped, so they
        // see them go; then drop the rest.
        localListener.close();
        remoteListener?.close();
        await backend.shutdown();
        hub.closeAll();
        await closeServer(localListener);
        if (remoteListener !== null) {
          await closeServer(remoteListener);
        }
        // Last: a client call already in flight may still need it.
        closeDb();
      })();
      return stopping;
    },
    socketPath,
  };
}
