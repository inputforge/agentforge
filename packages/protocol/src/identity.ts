/**
 * A device's long-lived identity: one X25519 key pair, kept in a 0600 file.
 *
 * Servers and clients both have one. A peer is known by its public key; the fingerprint
 * is only the short, human-comparable name for it.
 */

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { generateKeyPair, type KeyPair, keyPairFromPrivate } from "./noise.ts";

export interface Identity {
  keyPair: KeyPair;
  /** `fingerprint(keyPair.publicKey)`. */
  id: string;
}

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

/** 80 bits of SHA-256, base32: short enough to read aloud, long enough to not collide. */
export function fingerprint(publicKey: Buffer): string {
  return base32(createHash("sha256").update(publicKey).digest().subarray(0, 10));
}

export function encodeKey(key: Buffer): string {
  return key.toString("base64url");
}

export function decodeKey(text: string): Buffer {
  const key = Buffer.from(text, "base64url");
  if (key.length !== 32) {
    throw new Error("a key is 32 bytes");
  }
  return key;
}

function toIdentity(keyPair: KeyPair): Identity {
  return { id: fingerprint(keyPair.publicKey), keyPair };
}

/** Reads the identity at `path`, creating it on first use. */
export function loadOrCreateIdentity(path: string): Identity {
  try {
    const stored = JSON.parse(readFileSync(path, "utf8")) as { privateKey?: unknown };
    if (typeof stored.privateKey !== "string") {
      throw new Error(`${path}: no privateKey`);
    }
    return toIdentity(keyPairFromPrivate(decodeKey(stored.privateKey)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      // A corrupt identity is not silently replaced: every paired peer pins the old key.
      throw error;
    }
  }

  const keyPair = generateKeyPair();
  mkdirSync(dirname(path), { mode: 0o700, recursive: true });
  // Written aside and renamed, so a crash never leaves a truncated key behind.
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ privateKey: encodeKey(keyPair.privateKey) })}\n`, {
    mode: 0o600,
  });
  chmodSync(temp, 0o600);
  renameSync(temp, path);
  return toIdentity(keyPair);
}
