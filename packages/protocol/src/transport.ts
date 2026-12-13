/**
 * Opening connections: the local socket, and TLS-PSK over TCP.
 *
 * Remote connections are TLS 1.2 with ECDHE-PSK-CHACHA20-POLY1305 (RFC 7905) and no
 * certificates: both ends prove they hold the same 256-bit secret, and ephemeral ECDHE
 * gives forward secrecy. TLS 1.3 would be preferable, but Electron's BoringSSL has no
 * TLS 1.3 external-PSK support, and the desktop app and its local server both run on it.
 *
 * The PSK identity, sent in the clear, says which secret the client holds:
 *
 *   pair:<token id>    a one-time pairing link. The connection may only finish pairing.
 *   device:<device id> a paired device's own secret, issued when it paired.
 *
 * An identity the server does not know fails the handshake, so nothing unauthenticated
 * ever reaches the JSON-RPC layer.
 */

import { chmodSync, unlinkSync } from "node:fs";
import { connect, createServer as createNetServer, type Server, type Socket } from "node:net";
import tls from "node:tls";

const HANDSHAKE_TIMEOUT_MS = 10_000;
const KEEPALIVE_MS = 15_000;

const TLS_OPTIONS = {
  ciphers: "ECDHE-PSK-CHACHA20-POLY1305",
  maxVersion: "TLSv1.2",
  minVersion: "TLSv1.2",
} as const satisfies tls.SecureContextOptions;

export type PeerIdentity = { kind: "pair"; tokenId: string } | { kind: "device"; deviceId: string };

export function formatIdentity(identity: PeerIdentity): string {
  return identity.kind === "pair" ? `pair:${identity.tokenId}` : `device:${identity.deviceId}`;
}

export function parseIdentity(text: string): PeerIdentity | null {
  const match = /^(pair|device):([a-z0-9]{1,64})$/u.exec(text);
  if (match === null) {
    return null;
  }
  return match[1] === "pair"
    ? { kind: "pair", tokenId: match[2] }
    : { deviceId: match[2], kind: "device" };
}

// ─── Client ───────────────────────────────────────────────────────────────────

export interface ConnectOptions {
  host: string;
  port: number;
  identity: PeerIdentity;
  /** The 32-byte secret that identity names. */
  secret: Buffer;
}

/** Opens a TLS-PSK connection. Rejects if the server does not accept the secret. */
export function connectSecure(options: ConnectOptions): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      ...TLS_OPTIONS,
      // There is no certificate; the PSK authenticates the server too.
      checkServerIdentity: () => undefined,
      host: options.host,
      port: options.port,
      pskCallback: () => ({ identity: formatIdentity(options.identity), psk: options.secret }),
    });
    const timer = setTimeout(() => {
      socket.destroy(new Error(`could not reach ${options.host}:${options.port}`));
    }, HANDSHAKE_TIMEOUT_MS);
    socket.once("secureConnect", () => {
      clearTimeout(timer);
      socket.off("error", fail);
      socket.setNoDelay(true);
      socket.setKeepAlive(true, KEEPALIVE_MS);
      resolve(socket);
    });
    function fail(error: Error): void {
      clearTimeout(timer);
      socket.destroy();
      reject(describeRefusal(error, options.identity));
    }
    socket.once("error", fail);
  });
}

/** A PSK mismatch surfaces as an alert or a reset; say what it means for this identity. */
function describeRefusal(error: Error, identity: PeerIdentity): Error {
  const code = (error as NodeJS.ErrnoException).code ?? "";
  const refused =
    /ALERT|ECONNRESET|EPIPE/u.test(code) || /alert|socket disconnected/iu.test(error.message);
  if (!refused) {
    return error;
  }
  return new Error(
    identity.kind === "pair"
      ? "The server refused the pairing link. It may have expired or been used."
      : "The server refused this device. It may have been unpaired.",
    { cause: error },
  );
}

export function connectLocal(path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ path });
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(socket);
    });
    socket.once("error", reject);
  });
}

// ─── Server ───────────────────────────────────────────────────────────────────

export interface ListenOptions {
  host: string;
  port: number;
}

export interface SecureListener {
  /** The secret for an identity, or null to refuse it. */
  secretFor(identity: PeerIdentity): Buffer | null;
  onConnection(socket: tls.TLSSocket, identity: PeerIdentity): void;
  onRejected(error: Error, address: string | undefined): void;
}

/** Accepts TLS-PSK connections. A failed handshake is reported, then dropped. */
export function listenSecure(options: ListenOptions, listener: SecureListener): Promise<Server> {
  const identities = new WeakMap<tls.TLSSocket, PeerIdentity>();
  const server = tls.createServer(
    {
      ...TLS_OPTIONS,
      handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
      pskCallback: (socket, text) => {
        const identity = parseIdentity(text);
        const secret = identity === null ? null : listener.secretFor(identity);
        if (identity !== null && secret !== null) {
          identities.set(socket, identity);
        }
        return secret;
      },
    },
    (socket) => {
      const identity = identities.get(socket);
      if (identity === undefined) {
        socket.destroy();
        return;
      }
      socket.setNoDelay(true);
      socket.setKeepAlive(true, KEEPALIVE_MS);
      listener.onConnection(socket, identity);
    },
  );
  server.on("tlsClientError", (error, socket) => {
    listener.onRejected(error, socket.remoteAddress);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

/**
 * Accepts plain connections on a local socket that only this user can open.
 *
 * A stale socket file from a crashed server is removed; a live one means another server
 * owns this data directory, and starting a second would race its database.
 */
export async function listenLocal(
  path: string,
  onConnection: (socket: Socket) => void,
): Promise<Server> {
  if (process.platform !== "win32") {
    const live = await connectLocal(path).then(
      (socket) => {
        socket.destroy();
        return true;
      },
      () => false,
    );
    if (live) {
      throw new Error(`another AgentForge server is already running on ${path}`);
    }
    try {
      unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }

  const server = createNetServer(onConnection);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    // The umask covers the window between bind and chmod.
    const umask = process.umask(0o077);
    server.listen(path, () => {
      process.umask(umask);
      server.off("error", reject);
      if (process.platform !== "win32") {
        chmodSync(path, 0o600);
      }
      resolve(server);
    });
  });
}
