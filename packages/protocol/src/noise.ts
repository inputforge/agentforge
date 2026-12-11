/**
 * The Noise Protocol Framework (revision 34), for the two handshakes AgentForge uses:
 *
 *   Noise_IK_25519_AESGCM_SHA256      every connection from a paired device
 *   Noise_XXpsk3_25519_AESGCM_SHA256  pairing, with the one-time token as the PSK
 *
 * Built on node:crypto alone: X25519, AES-256-GCM and SHA-256 are all native there, and a
 * crypto dependency would be one more thing to audit. AESGCM rather than ChaChaPoly
 * because Electron's Node is built on BoringSSL, whose `createCipheriv` has no
 * chacha20-poly1305, and the local server and the desktop client both run on it.
 * Checked against the cacophony test vectors (noise.test.ts).
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  type KeyObject,
} from "node:crypto";

const DHLEN = 32;
const HASHLEN = 32;
const TAGLEN = 16;
/** Noise caps every message, handshake or transport, at 65535 bytes. */
export const MAX_NOISE_MESSAGE = 65535;
export const MAX_NOISE_PLAINTEXT = MAX_NOISE_MESSAGE - TAGLEN;

// DER wrappers for raw X25519 keys: node:crypto imports keys as KeyObjects only.
const PKCS8_X25519_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");
const SPKI_X25519_PREFIX = Buffer.from("302a300506032b656e032100", "hex");

export interface KeyPair {
  publicKey: Buffer;
  privateKey: Buffer;
}

function privateKeyObject(privateKey: Buffer): KeyObject {
  return createPrivateKey({
    format: "der",
    key: Buffer.concat([PKCS8_X25519_PREFIX, privateKey]),
    type: "pkcs8",
  });
}

function publicKeyObject(publicKey: Buffer): KeyObject {
  return createPublicKey({
    format: "der",
    key: Buffer.concat([SPKI_X25519_PREFIX, publicKey]),
    type: "spki",
  });
}

export function keyPairFromPrivate(privateKey: Buffer): KeyPair {
  if (privateKey.length !== DHLEN) {
    throw new Error("an X25519 private key is 32 bytes");
  }
  const spki = createPublicKey(privateKeyObject(privateKey)).export({
    format: "der",
    type: "spki",
  });
  return { privateKey: Buffer.from(privateKey), publicKey: spki.subarray(-DHLEN) };
}

export function generateKeyPair(): KeyPair {
  const { privateKey } = generateKeyPairSync("x25519");
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });
  return keyPairFromPrivate(pkcs8.subarray(-DHLEN));
}

function dh(keyPair: KeyPair, publicKey: Buffer): Buffer {
  return diffieHellman({
    privateKey: privateKeyObject(keyPair.privateKey),
    publicKey: publicKeyObject(publicKey),
  });
}

function hash(...parts: Buffer[]): Buffer {
  const h = createHash("sha256");
  for (const part of parts) {
    h.update(part);
  }
  return h.digest();
}

function hmac(key: Buffer, ...parts: Buffer[]): Buffer {
  const h = createHmac("sha256", key);
  for (const part of parts) {
    h.update(part);
  }
  return h.digest();
}

function hkdf(chainingKey: Buffer, ikm: Buffer, outputs: 2 | 3): Buffer[] {
  const tempKey = hmac(chainingKey, ikm);
  const out1 = hmac(tempKey, Buffer.from([1]));
  const out2 = hmac(tempKey, out1, Buffer.from([2]));
  if (outputs === 2) {
    return [out1, out2];
  }
  return [out1, out2, hmac(tempKey, out2, Buffer.from([3]))];
}

// ─── CipherState ──────────────────────────────────────────────────────────────

export class CipherState {
  private key: Buffer | null = null;
  private nonce = 0n;

  constructor(key: Buffer | null = null) {
    this.key = key;
  }

  hasKey(): boolean {
    return this.key !== null;
  }

  private nonceBytes(): Buffer {
    // 2^64-1 is reserved; reaching it means 18 quintillion messages, so it is a bug.
    if (this.nonce >= 0xffffffffffffffffn) {
      throw new Error("noise: nonce exhausted");
    }
    // AESGCM's nonce: 32 zero bits, then the counter big-endian (ChaChaPoly's is little).
    const nonce = Buffer.alloc(12);
    nonce.writeBigUInt64BE(this.nonce, 4);
    return nonce;
  }

  encryptWithAd(ad: Buffer, plaintext: Buffer): Buffer {
    if (this.key === null) {
      return Buffer.from(plaintext);
    }
    const cipher = createCipheriv("aes-256-gcm", this.key, this.nonceBytes(), {
      authTagLength: TAGLEN,
    });
    cipher.setAAD(ad);
    const out = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    this.nonce += 1n;
    return out;
  }

  decryptWithAd(ad: Buffer, ciphertext: Buffer): Buffer {
    if (this.key === null) {
      return Buffer.from(ciphertext);
    }
    if (ciphertext.length < TAGLEN) {
      throw new Error("noise: ciphertext shorter than its tag");
    }
    const body = ciphertext.subarray(0, ciphertext.length - TAGLEN);
    const decipher = createDecipheriv("aes-256-gcm", this.key, this.nonceBytes(), {
      authTagLength: TAGLEN,
    });
    decipher.setAAD(ad);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - TAGLEN));
    let out: Buffer;
    try {
      out = Buffer.concat([decipher.update(body), decipher.final()]);
    } catch {
      throw new Error("noise: decryption failed");
    }
    // Only advance on success: a forged message must not desynchronise the session.
    this.nonce += 1n;
    return out;
  }

  encrypt(plaintext: Buffer): Buffer {
    return this.encryptWithAd(Buffer.alloc(0), plaintext);
  }

  decrypt(ciphertext: Buffer): Buffer {
    return this.decryptWithAd(Buffer.alloc(0), ciphertext);
  }
}

// ─── SymmetricState ───────────────────────────────────────────────────────────

class SymmetricState {
  private chainingKey: Buffer;
  h: Buffer;
  private cipher = new CipherState();

  constructor(protocolName: string) {
    const name = Buffer.from(protocolName, "ascii");
    this.h = name.length <= HASHLEN ? Buffer.concat([name], HASHLEN) : hash(name);
    this.chainingKey = Buffer.from(this.h);
  }

  hasKey(): boolean {
    return this.cipher.hasKey();
  }

  mixKey(ikm: Buffer): void {
    const [ck, tempKey] = hkdf(this.chainingKey, ikm, 2);
    this.chainingKey = ck;
    this.cipher = new CipherState(tempKey);
  }

  mixHash(data: Buffer): void {
    this.h = hash(this.h, data);
  }

  mixKeyAndHash(ikm: Buffer): void {
    const [ck, tempH, tempKey] = hkdf(this.chainingKey, ikm, 3);
    this.chainingKey = ck;
    this.mixHash(tempH);
    this.cipher = new CipherState(tempKey);
  }

  encryptAndHash(plaintext: Buffer): Buffer {
    const ciphertext = this.cipher.encryptWithAd(this.h, plaintext);
    this.mixHash(ciphertext);
    return ciphertext;
  }

  decryptAndHash(ciphertext: Buffer): Buffer {
    const plaintext = this.cipher.decryptWithAd(this.h, ciphertext);
    this.mixHash(ciphertext);
    return plaintext;
  }

  split(): [CipherState, CipherState] {
    const [k1, k2] = hkdf(this.chainingKey, Buffer.alloc(0), 2);
    return [new CipherState(k1), new CipherState(k2)];
  }
}

// ─── Patterns ─────────────────────────────────────────────────────────────────

type Token = "e" | "s" | "ee" | "es" | "se" | "ss" | "psk";

interface Pattern {
  name: string;
  /** Pre-message: the initiator already knows the responder's static key. */
  responderStaticKnown: boolean;
  /** Message token lists, alternating initiator → responder → initiator. */
  messages: Token[][];
  psk: boolean;
}

export const IK: Pattern = {
  messages: [
    ["e", "es", "s", "ss"],
    ["e", "ee", "se"],
  ],
  name: "Noise_IK_25519_AESGCM_SHA256",
  psk: false,
  responderStaticKnown: true,
};

export const XXpsk3: Pattern = {
  messages: [["e"], ["e", "ee", "s", "es"], ["s", "se", "psk"]],
  name: "Noise_XXpsk3_25519_AESGCM_SHA256",
  psk: true,
  responderStaticKnown: false,
};

export interface HandshakeOptions {
  pattern: Pattern;
  initiator: boolean;
  prologue: Buffer;
  staticKey: KeyPair;
  /** The responder's static public key, for patterns where the initiator knows it. */
  remoteStatic?: Buffer;
  psk?: Buffer;
  /** Tests only: fixes the ephemeral key so a run reproduces a vector. */
  ephemeralKey?: KeyPair;
}

export interface HandshakeResult {
  /** Encrypts what this side sends. */
  send: CipherState;
  /** Decrypts what this side receives. */
  receive: CipherState;
  /** The peer's static public key, authenticated by the handshake. */
  remoteStatic: Buffer;
  handshakeHash: Buffer;
}

export class HandshakeState {
  private readonly symmetric: SymmetricState;
  private readonly pattern: Pattern;
  private readonly initiator: boolean;
  private readonly s: KeyPair;
  private e: KeyPair | null = null;
  private readonly presetEphemeral: KeyPair | undefined;
  private rs: Buffer | null;
  private re: Buffer | null = null;
  private psk: Buffer | null;
  private step = 0;
  private result: HandshakeResult | null = null;

  constructor(options: HandshakeOptions) {
    this.pattern = options.pattern;
    this.initiator = options.initiator;
    this.s = options.staticKey;
    this.rs = options.remoteStatic ?? null;
    this.psk = options.psk ?? null;
    this.presetEphemeral = options.ephemeralKey;

    if (this.pattern.psk && this.psk?.length !== 32) {
      throw new Error("noise: this pattern needs a 32-byte PSK");
    }

    this.symmetric = new SymmetricState(this.pattern.name);
    this.symmetric.mixHash(options.prologue);
    if (this.pattern.responderStaticKnown) {
      const responderStatic = this.initiator ? this.rs : this.s.publicKey;
      if (responderStatic === null) {
        throw new Error("noise: the initiator must know the responder's static key");
      }
      this.symmetric.mixHash(responderStatic);
    }
  }

  /** Whose turn it is to write. */
  isMyTurn(): boolean {
    return this.step % 2 === (this.initiator ? 0 : 1);
  }

  isComplete(): boolean {
    return this.result !== null;
  }

  /** The peer's static key as soon as a message has carried it, before the handshake ends. */
  remoteStaticKey(): Buffer | null {
    return this.rs;
  }

  complete(): HandshakeResult {
    if (this.result === null) {
      throw new Error("noise: handshake not complete");
    }
    return this.result;
  }

  writeMessage(payload: Buffer = Buffer.alloc(0)): Buffer {
    if (!this.isMyTurn() || this.result !== null) {
      throw new Error("noise: not our turn to write");
    }
    const parts: Buffer[] = [];
    for (const token of this.pattern.messages[this.step]) {
      switch (token) {
        case "e": {
          this.e = this.presetEphemeral ?? generateKeyPair();
          parts.push(this.e.publicKey);
          this.symmetric.mixHash(this.e.publicKey);
          if (this.pattern.psk) {
            this.symmetric.mixKey(this.e.publicKey);
          }
          break;
        }
        case "s": {
          parts.push(this.symmetric.encryptAndHash(this.s.publicKey));
          break;
        }
        default: {
          this.mixToken(token);
        }
      }
    }
    parts.push(this.symmetric.encryptAndHash(payload));
    const message = Buffer.concat(parts);
    if (message.length > MAX_NOISE_MESSAGE) {
      throw new Error("noise: handshake message too large");
    }
    this.advance();
    return message;
  }

  readMessage(message: Buffer): Buffer {
    if (this.isMyTurn() || this.result !== null) {
      throw new Error("noise: not our turn to read");
    }
    let offset = 0;
    const take = (length: number): Buffer => {
      if (offset + length > message.length) {
        throw new Error("noise: handshake message truncated");
      }
      const out = message.subarray(offset, offset + length);
      offset += length;
      return out;
    };

    for (const token of this.pattern.messages[this.step]) {
      switch (token) {
        case "e": {
          this.re = Buffer.from(take(DHLEN));
          this.symmetric.mixHash(this.re);
          if (this.pattern.psk) {
            this.symmetric.mixKey(this.re);
          }
          break;
        }
        case "s": {
          const length = this.symmetric.hasKey() ? DHLEN + TAGLEN : DHLEN;
          this.rs = this.symmetric.decryptAndHash(take(length));
          break;
        }
        default: {
          this.mixToken(token);
        }
      }
    }
    const payload = this.symmetric.decryptAndHash(message.subarray(offset));
    this.advance();
    return payload;
  }

  private mixToken(token: Exclude<Token, "e" | "s">): void {
    const need = <T>(value: T | null, what: string): T => {
      if (value === null) {
        throw new Error(`noise: missing ${what}`);
      }
      return value;
    };
    switch (token) {
      case "ee": {
        this.symmetric.mixKey(dh(need(this.e, "e"), need(this.re, "re")));
        break;
      }
      case "es": {
        this.symmetric.mixKey(
          this.initiator
            ? dh(need(this.e, "e"), need(this.rs, "rs"))
            : dh(this.s, need(this.re, "re")),
        );
        break;
      }
      case "se": {
        this.symmetric.mixKey(
          this.initiator
            ? dh(this.s, need(this.re, "re"))
            : dh(need(this.e, "e"), need(this.rs, "rs")),
        );
        break;
      }
      case "ss": {
        this.symmetric.mixKey(dh(this.s, need(this.rs, "rs")));
        break;
      }
      case "psk": {
        this.symmetric.mixKeyAndHash(need(this.psk, "psk"));
        break;
      }
    }
  }

  private advance(): void {
    this.step += 1;
    if (this.step < this.pattern.messages.length) {
      return;
    }
    const [c1, c2] = this.symmetric.split();
    if (this.rs === null) {
      throw new Error("noise: handshake finished without the peer's static key");
    }
    this.result = {
      handshakeHash: Buffer.from(this.symmetric.h),
      receive: this.initiator ? c2 : c1,
      remoteStatic: this.rs,
      send: this.initiator ? c1 : c2,
    };
    // Nothing secret may outlive the handshake.
    this.e = null;
    this.psk = null;
  }
}
