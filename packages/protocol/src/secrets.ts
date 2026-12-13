/**
 * Random identifiers and the 256-bit secrets used as TLS PSKs.
 */

import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const SECRET_BYTES = 32;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32[(value << (5 - bits)) & 31];
  }
  return out;
}

/** 80 random bits, base32: short enough to read aloud, long enough to never collide. */
export function newId(): string {
  return base32(randomBytes(10));
}

export function newSecret(): Buffer {
  return randomBytes(SECRET_BYTES);
}

export function encodeSecret(secret: Buffer): string {
  return secret.toString("base64url");
}

export function decodeSecret(text: string): Buffer {
  const secret = Buffer.from(text, "base64url");
  if (secret.length !== SECRET_BYTES) {
    throw new Error(`a secret is ${SECRET_BYTES} bytes`);
  }
  return secret;
}

/** Writes aside and renames, so a crash never leaves a truncated file. Mode 0600. */
export function writePrivateFile(path: string, content: string): void {
  mkdirSync(dirname(path), { mode: 0o700, recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, content, { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, path);
}

/** A server's stable id, kept at `path`; created on first use. */
export function loadOrCreateServerId(path: string): string {
  try {
    const stored = JSON.parse(readFileSync(path, "utf8")) as { id?: unknown };
    if (typeof stored.id === "string" && /^[a-z2-7]{16}$/u.test(stored.id)) {
      return stored.id;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  const id = newId();
  writePrivateFile(path, `${JSON.stringify({ id })}\n`);
  return id;
}
