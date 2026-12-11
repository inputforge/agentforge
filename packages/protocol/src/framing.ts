/**
 * Length-prefixed frames over a byte stream.
 *
 * Secure connections use 2-byte lengths, because a Noise message is at most 65535 bytes.
 * The local socket carries plaintext JSON and uses 4-byte lengths.
 */

import type { Socket } from "node:net";

export type HeaderSize = 2 | 4;

export function encodeFrame(payload: Buffer, header: HeaderSize): Buffer {
  const out = Buffer.allocUnsafe(header + payload.length);
  if (header === 2) {
    if (payload.length > 0xffff) {
      throw new Error("frame too large");
    }
    out.writeUInt16BE(payload.length, 0);
  } else {
    out.writeUInt32BE(payload.length, 0);
  }
  payload.copy(out, header);
  return out;
}

type Waiter = { resolve: (frame: Buffer) => void; reject: (error: Error) => void };

/**
 * Splits a socket's bytes into frames.
 *
 * Starts in pull mode (`next()`), which is what a handshake wants, and switches to push
 * mode (`onFrame()`) once a session is up. Frames that arrived in between are kept, so
 * nothing the peer sent straight after its last handshake message is lost.
 */
export class FrameReader {
  private buffer: Buffer = Buffer.alloc(0);
  private readonly queue: Buffer[] = [];
  private readonly waiters: Waiter[] = [];
  private handler: ((frame: Buffer) => void) | null = null;
  private failure: Error | null = null;

  constructor(
    socket: Socket,
    private readonly header: HeaderSize,
    private readonly maxFrame: number,
  ) {
    socket.on("data", (chunk: Buffer) => this.push(chunk, socket));
    socket.on("close", () => this.fail(new Error("connection closed")));
    socket.on("error", (error) => this.fail(error));
  }

  private push(chunk: Buffer, socket: Socket): void {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= this.header) {
      const length = this.header === 2 ? this.buffer.readUInt16BE(0) : this.buffer.readUInt32BE(0);
      if (length > this.maxFrame) {
        // A peer that announces an oversized frame is broken or hostile; buffering
        // toward it would let it pin arbitrary memory.
        socket.destroy(new Error(`frame of ${length} bytes exceeds ${this.maxFrame}`));
        return;
      }
      if (this.buffer.length < this.header + length) {
        return;
      }
      const frame = this.buffer.subarray(this.header, this.header + length);
      this.buffer = this.buffer.subarray(this.header + length);
      this.deliver(Buffer.from(frame));
    }
  }

  private deliver(frame: Buffer): void {
    if (this.handler !== null) {
      this.handler(frame);
      return;
    }
    const waiter = this.waiters.shift();
    if (waiter !== undefined) {
      waiter.resolve(frame);
      return;
    }
    this.queue.push(frame);
  }

  private fail(error: Error): void {
    this.failure ??= error;
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(this.failure);
    }
  }

  next(): Promise<Buffer> {
    const queued = this.queue.shift();
    if (queued !== undefined) {
      return Promise.resolve(queued);
    }
    if (this.failure !== null) {
      return Promise.reject(this.failure);
    }
    return new Promise((resolve, reject) => this.waiters.push({ reject, resolve }));
  }

  onFrame(handler: (frame: Buffer) => void): void {
    this.handler = handler;
    for (const frame of this.queue.splice(0)) {
      handler(frame);
    }
  }
}
