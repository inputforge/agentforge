/**
 * A message channel: JSON values in, JSON values out, over one socket.
 *
 * Two kinds, chosen by where the peer is:
 * - plain, for the local socket. Its file mode is the access control (only the user can
 *   open it), and encrypting bytes that never leave the machine buys nothing.
 * - secure, for TCP. Every message is sealed with the Noise transport keys.
 */

import type { Socket } from "node:net";

import { encodeFrame, FrameReader } from "./framing.ts";
import { type CipherState, MAX_NOISE_PLAINTEXT } from "./noise.ts";

/** Cap on one reassembled message. Attachments are the largest thing anyone sends. */
export const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

const CHUNK_MORE = 0;
const CHUNK_LAST = 1;
/** One flag byte per Noise message says whether more chunks of the same message follow. */
const CHUNK_BYTES = MAX_NOISE_PLAINTEXT - 1;

export interface MessageChannel {
  send(message: unknown): void;
  onMessage(handler: (message: unknown) => void): void;
  /** Fires once, when the socket closes for any reason. */
  onClose(handler: (error: Error | null) => void): void;
  close(error?: Error): void;
  /** The peer's static public key; null on the local socket. */
  readonly peerKey: Buffer | null;
}

abstract class BaseChannel implements MessageChannel {
  private messageHandler: ((message: unknown) => void) | null = null;
  /** Messages that arrived before anyone listened, e.g. right after the handshake. */
  private early: unknown[] = [];
  private readonly closeHandlers: ((error: Error | null) => void)[] = [];
  private closed = false;
  private closeError: Error | null = null;

  constructor(
    protected readonly socket: Socket,
    private readonly reader: FrameReader,
    readonly peerKey: Buffer | null,
  ) {
    socket.on("error", (error) => {
      this.closeError ??= error;
    });
    socket.on("close", () => {
      this.closed = true;
      for (const handler of this.closeHandlers.splice(0)) {
        handler(this.closeError);
      }
    });
  }

  /** Separate from the constructor: queued frames must not reach a half-built subclass. */
  start(): this {
    this.reader.onFrame((frame) => {
      let message: unknown;
      try {
        const payload = this.receiveFrame(frame);
        if (payload === undefined) {
          return;
        }
        message = JSON.parse(payload.toString("utf8"));
      } catch (error) {
        this.close(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      if (this.messageHandler === null) {
        this.early.push(message);
      } else {
        this.messageHandler(message);
      }
    });
    return this;
  }

  protected abstract receiveFrame(frame: Buffer): Buffer | undefined;
  protected abstract encodeMessage(payload: Buffer): Buffer[];

  send(message: unknown): void {
    if (this.closed || this.socket.destroyed) {
      return;
    }
    const payload = Buffer.from(JSON.stringify(message), "utf8");
    if (payload.length > MAX_MESSAGE_BYTES) {
      throw new Error(`message of ${payload.length} bytes exceeds ${MAX_MESSAGE_BYTES}`);
    }
    for (const frame of this.encodeMessage(payload)) {
      this.socket.write(frame);
    }
  }

  onMessage(handler: (message: unknown) => void): void {
    this.messageHandler = handler;
    for (const message of this.early.splice(0)) {
      handler(message);
    }
  }

  onClose(handler: (error: Error | null) => void): void {
    if (this.closed) {
      handler(this.closeError);
      return;
    }
    this.closeHandlers.push(handler);
  }

  close(error?: Error): void {
    if (error) {
      this.closeError ??= error;
    }
    this.socket.destroy();
  }
}

class PlainChannel extends BaseChannel {
  protected receiveFrame(frame: Buffer): Buffer {
    return frame;
  }

  protected encodeMessage(payload: Buffer): Buffer[] {
    return [encodeFrame(payload, 4)];
  }
}

class SecureChannel extends BaseChannel {
  private pending: Buffer[] = [];
  private pendingBytes = 0;

  constructor(
    socket: Socket,
    reader: FrameReader,
    peerKey: Buffer,
    private readonly sendCipher: CipherState,
    private readonly receiveCipher: CipherState,
  ) {
    super(socket, reader, peerKey);
  }

  protected receiveFrame(frame: Buffer): Buffer | undefined {
    const plaintext = this.receiveCipher.decrypt(frame);
    if (plaintext.length === 0) {
      throw new Error("empty chunk");
    }
    const flag = plaintext[0];
    this.pendingBytes += plaintext.length - 1;
    if (this.pendingBytes > MAX_MESSAGE_BYTES) {
      throw new Error("message exceeds the size limit");
    }
    this.pending.push(plaintext.subarray(1));
    if (flag === CHUNK_MORE) {
      return undefined;
    }
    if (flag !== CHUNK_LAST) {
      throw new Error("bad chunk flag");
    }
    const message = Buffer.concat(this.pending);
    this.pending = [];
    this.pendingBytes = 0;
    return message;
  }

  protected encodeMessage(payload: Buffer): Buffer[] {
    const frames: Buffer[] = [];
    for (let offset = 0; offset < payload.length || offset === 0; offset += CHUNK_BYTES) {
      const chunk = payload.subarray(offset, offset + CHUNK_BYTES);
      const last = offset + CHUNK_BYTES >= payload.length;
      const plaintext = Buffer.concat([Buffer.from([last ? CHUNK_LAST : CHUNK_MORE]), chunk]);
      frames.push(encodeFrame(this.sendCipher.encrypt(plaintext), 2));
      if (last) {
        break;
      }
    }
    return frames;
  }
}

export function plainChannel(socket: Socket, reader?: FrameReader): MessageChannel {
  return new PlainChannel(
    socket,
    reader ?? new FrameReader(socket, 4, MAX_MESSAGE_BYTES),
    null,
  ).start();
}

export function secureChannel(
  socket: Socket,
  reader: FrameReader,
  keys: { send: CipherState; receive: CipherState; remoteStatic: Buffer },
): MessageChannel {
  return new SecureChannel(socket, reader, keys.remoteStatic, keys.send, keys.receive).start();
}
