/**
 * Opening channels: the local socket, and Noise-secured TCP.
 *
 * A secure connection starts with one frame of `[mode][first handshake message]`:
 *
 *   MODE_CONNECT  Noise_IK. The client is already paired; the server accepts it only if
 *                 its static key is in the paired-device list.
 *   MODE_PAIR     Noise_XXpsk3. The mode byte is followed by a pairing-token id, in the
 *                 clear, which selects the PSK: the token's secret. The client checks the server's
 *                 static key against the one in its pairing link, and the server adds the
 *                 client's key to its paired devices once the PSK checks out.
 *
 * The mode and token id are part of the Noise prologue, so a man in the middle cannot
 * rewrite them.
 * Nothing the server parses before the handshake completes is more than a key and an id,
 * and an unknown device is dropped without a reply.
 */

import { chmodSync, unlinkSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";

import { type MessageChannel, plainChannel, secureChannel } from "./channel.ts";
import { encodeFrame, FrameReader } from "./framing.ts";
import type { Identity } from "./identity.ts";
import { type HandshakeResult, HandshakeState, IK, MAX_NOISE_MESSAGE, XXpsk3 } from "./noise.ts";
import { PAIRING_TOKEN_ID_BYTES, type PairingToken } from "./pairing.ts";

const MODE_CONNECT = 1;
const MODE_PAIR = 2;
const HANDSHAKE_TIMEOUT_MS = 10_000;
const KEEPALIVE_MS = 15_000;
const MAX_DEVICE_NAME = 200;
/**
 * XX ends on the client's message, so the client would otherwise consider itself paired
 * before the server has checked the PSK. The server's first transport message confirms it.
 */
const PAIRED_ACK = Buffer.from("agentforge/paired", "ascii");

function prologue(mode: number, tokenId: Buffer = Buffer.alloc(0)): Buffer {
  return Buffer.concat([Buffer.from("agentforge/1", "ascii"), Buffer.from([mode]), tokenId]);
}

/** Destroys the socket if `work` takes longer than a handshake should. */
async function withDeadline<T>(socket: Socket, work: Promise<T>): Promise<T> {
  const timer = setTimeout(() => {
    socket.destroy(new Error("handshake timed out"));
  }, HANDSHAKE_TIMEOUT_MS);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
  }
}

function openSocket(host: string, port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy(new Error(`could not reach ${host}:${port}`));
    }, HANDSHAKE_TIMEOUT_MS);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.off("error", reject);
      socket.setNoDelay(true);
      socket.setKeepAlive(true, KEEPALIVE_MS);
      resolve(socket);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

// ─── Client ───────────────────────────────────────────────────────────────────

export interface ConnectOptions {
  host: string;
  port: number;
  identity: Identity;
  /** The server's static public key, pinned at pairing. */
  serverKey: Buffer;
}

export interface PairOptions extends ConnectOptions {
  token: PairingToken;
  /** Shown in the server's paired-device list. */
  deviceName: string;
}

async function clientHandshake(
  socket: Socket,
  reader: FrameReader,
  options: ConnectOptions | PairOptions,
): Promise<HandshakeResult> {
  if (!("token" in options)) {
    const handshake = new HandshakeState({
      initiator: true,
      pattern: IK,
      prologue: prologue(MODE_CONNECT),
      remoteStatic: options.serverKey,
      staticKey: options.identity.keyPair,
    });
    const first = handshake.writeMessage();
    socket.write(encodeFrame(Buffer.concat([Buffer.from([MODE_CONNECT]), first]), 2));
    handshake.readMessage(await reader.next());
    return handshake.complete();
  }

  const handshake = new HandshakeState({
    initiator: true,
    pattern: XXpsk3,
    prologue: prologue(MODE_PAIR, options.token.id),
    psk: options.token.secret,
    staticKey: options.identity.keyPair,
  });
  const first = handshake.writeMessage();
  socket.write(encodeFrame(Buffer.concat([Buffer.from([MODE_PAIR]), options.token.id, first]), 2));
  handshake.readMessage(await reader.next());
  // Message 2 carried the server's static key. It must be the one the link vouched for,
  // or this is someone else's server and nothing more may be sent to it.
  const third = handshake.writeMessage(Buffer.from(options.deviceName.slice(0, MAX_DEVICE_NAME)));
  const result = handshake.complete();
  if (!result.remoteStatic.equals(options.serverKey)) {
    throw new Error("The server's key does not match the pairing link.");
  }
  socket.write(encodeFrame(third, 2));
  if (!result.receive.decrypt(await reader.next()).equals(PAIRED_ACK)) {
    throw new Error("The server did not confirm the pairing.");
  }
  return result;
}

async function openSecure(options: ConnectOptions | PairOptions): Promise<MessageChannel> {
  const socket = await openSocket(options.host, options.port);
  const reader = new FrameReader(socket, 2, MAX_NOISE_MESSAGE);
  try {
    const keys = await withDeadline(socket, clientHandshake(socket, reader, options));
    return secureChannel(socket, reader, keys);
  } catch (error) {
    socket.destroy();
    // A server that does not know this device closes without a word, which the reader
    // reports as a closed connection mid-handshake.
    if (error instanceof Error && error.message === "connection closed") {
      throw new Error(
        !("token" in options)
          ? "The server refused this device. It may have been unpaired."
          : "The server refused the pairing link. It may have expired or been used.",
        { cause: error },
      );
    }
    throw error;
  }
}

/** Connects as an already-paired device. */
export function connectSecure(options: ConnectOptions): Promise<MessageChannel> {
  return openSecure(options);
}

/** Pairs this device using a link's token, and returns the session it opened. */
export function pairSecure(options: PairOptions): Promise<MessageChannel> {
  return openSecure(options);
}

export function connectLocal(path: string): Promise<MessageChannel> {
  return new Promise((resolve, reject) => {
    const socket = connect({ path });
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(plainChannel(socket));
    });
    socket.once("error", reject);
  });
}

// ─── Server ───────────────────────────────────────────────────────────────────

export interface SecureServerAuth {
  identity: Identity;
  isPaired(publicKey: Buffer): boolean;
  /** The secret for a pairing token, consumed by this call; null if unknown or expired. */
  redeemPairingToken(id: Buffer): Buffer | null;
  onPaired(publicKey: Buffer, deviceName: string): void;
}

async function serverHandshake(
  reader: FrameReader,
  socket: Socket,
  auth: SecureServerAuth,
): Promise<HandshakeResult> {
  const first = await reader.next();
  const mode = first[0];
  const message = first.subarray(1);

  if (mode === MODE_CONNECT) {
    const handshake = new HandshakeState({
      initiator: false,
      pattern: IK,
      prologue: prologue(MODE_CONNECT),
      staticKey: auth.identity.keyPair,
    });
    handshake.readMessage(message);
    // IK reveals the client's static key in message 1; refuse before answering.
    const clientKey = handshake.remoteStaticKey();
    if (clientKey === null || !auth.isPaired(clientKey)) {
      throw new Error("unpaired device");
    }
    socket.write(encodeFrame(handshake.writeMessage(), 2));
    return handshake.complete();
  }

  if (mode === MODE_PAIR) {
    if (message.length < PAIRING_TOKEN_ID_BYTES) {
      throw new Error("malformed pairing request");
    }
    const tokenId = message.subarray(0, PAIRING_TOKEN_ID_BYTES);
    const secret = auth.redeemPairingToken(tokenId);
    if (secret === null) {
      throw new Error("unknown or expired pairing token");
    }
    const handshake = new HandshakeState({
      initiator: false,
      pattern: XXpsk3,
      prologue: prologue(MODE_PAIR, tokenId),
      psk: secret,
      staticKey: auth.identity.keyPair,
    });
    handshake.readMessage(message.subarray(PAIRING_TOKEN_ID_BYTES));
    socket.write(encodeFrame(handshake.writeMessage(), 2));
    const deviceName = handshake.readMessage(await reader.next()).toString("utf8");
    const result = handshake.complete();
    auth.onPaired(result.remoteStatic, deviceName.slice(0, MAX_DEVICE_NAME) || "Unnamed device");
    socket.write(encodeFrame(result.send.encrypt(PAIRED_ACK), 2));
    return result;
  }

  throw new Error("unknown connection mode");
}

export interface ListenOptions {
  host: string;
  port: number;
}

/** Accepts Noise-secured connections. Failed handshakes are reported, then dropped. */
export function listenSecure(
  options: ListenOptions,
  auth: SecureServerAuth,
  onChannel: (channel: MessageChannel) => void,
  onRejected: (error: Error, address: string | undefined) => void,
): Promise<Server> {
  const server = createServer((socket) => {
    socket.setNoDelay(true);
    socket.setKeepAlive(true, KEEPALIVE_MS);
    socket.on("error", () => {
      // Surfaced through the handshake or the channel; without a listener it would throw.
    });
    const reader = new FrameReader(socket, 2, MAX_NOISE_MESSAGE);
    withDeadline(socket, serverHandshake(reader, socket, auth)).then(
      (keys) => onChannel(secureChannel(socket, reader, keys)),
      (error: Error) => {
        onRejected(error, socket.remoteAddress);
        socket.destroy();
      },
    );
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
  onChannel: (channel: MessageChannel) => void,
): Promise<Server> {
  if (process.platform !== "win32") {
    const live = await connectLocal(path).then(
      (channel) => {
        channel.close();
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

  const server = createServer((socket) => {
    socket.on("error", () => {
      // Reported through the channel's close.
    });
    onChannel(plainChannel(socket));
  });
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
