/**
 * Pairing links: everything a new device needs to reach a server and prove it was invited.
 *
 *   agentforge://pair?host=<host>&port=<port>&key=<server public key>&token=<id+secret>
 *
 * The server key lets the client authenticate the server during pairing (no trust on first
 * use). The token's secret is the Noise PSK; its id tells the server which PSK to use and
 * travels in the clear. Anyone holding the link can pair once, before it expires: it is a
 * credential and must be shared like one.
 */

import { randomBytes } from "node:crypto";

import { decodeKey, encodeKey } from "./identity.ts";

export const PAIRING_TOKEN_ID_BYTES = 8;
export const PAIRING_SECRET_BYTES = 32;

export interface PairingToken {
  id: Buffer;
  secret: Buffer;
}

export interface PairingLink {
  host: string;
  port: number;
  serverKey: Buffer;
  token: PairingToken;
}

export function createPairingToken(): PairingToken {
  return { id: randomBytes(PAIRING_TOKEN_ID_BYTES), secret: randomBytes(PAIRING_SECRET_BYTES) };
}

export function formatPairingLink(link: PairingLink): string {
  const params = new URLSearchParams({
    host: link.host,
    key: encodeKey(link.serverKey),
    port: String(link.port),
    token: Buffer.concat([link.token.id, link.token.secret]).toString("base64url"),
  });
  return `agentforge://pair?${params.toString()}`;
}

export function parsePairingLink(text: string): PairingLink {
  // Accept the link inside whatever was copied with it, such as the CLI's whole output.
  const found = /agentforge:\/\/pair\?\S+/u.exec(text)?.[0];
  if (found === undefined) {
    throw new Error("Not a pairing link.");
  }
  let url: URL;
  try {
    url = new URL(found);
  } catch {
    throw new Error("Not a pairing link.");
  }
  if (url.protocol !== "agentforge:" || url.hostname !== "pair") {
    throw new Error("Not a pairing link.");
  }
  const host = url.searchParams.get("host");
  const port = Number(url.searchParams.get("port"));
  const key = url.searchParams.get("key");
  const token = Buffer.from(url.searchParams.get("token") ?? "", "base64url");
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !key) {
    throw new Error("The pairing link is incomplete.");
  }
  if (token.length !== PAIRING_TOKEN_ID_BYTES + PAIRING_SECRET_BYTES) {
    throw new Error("The pairing link's token is malformed.");
  }
  return {
    host,
    port,
    serverKey: decodeKey(key),
    token: {
      id: token.subarray(0, PAIRING_TOKEN_ID_BYTES),
      secret: token.subarray(PAIRING_TOKEN_ID_BYTES),
    },
  };
}
