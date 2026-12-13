/**
 * Pairing links: everything a new device needs to reach a server and prove it was invited.
 *
 *   agentforge://pair?host=<host>&port=<port>&token=<id+secret>
 *
 * The token's secret is the TLS PSK for one pairing connection, and its id is the PSK
 * identity that selects it. Completing that handshake proves the server holds the same
 * secret, so the link authenticates the server as well. Anyone holding the link can pair
 * once, before it expires: it is a credential and must be shared like one.
 */

import { randomBytes } from "node:crypto";

export const PAIRING_TOKEN_ID_BYTES = 8;
export const PAIRING_SECRET_BYTES = 32;

export interface PairingToken {
  /** Lowercase hex, so it is a valid PSK identity. */
  id: string;
  secret: Buffer;
}

export interface PairingLink {
  host: string;
  port: number;
  token: PairingToken;
}

export function createPairingToken(): PairingToken {
  return {
    id: randomBytes(PAIRING_TOKEN_ID_BYTES).toString("hex"),
    secret: randomBytes(PAIRING_SECRET_BYTES),
  };
}

export function formatPairingLink(link: PairingLink): string {
  const params = new URLSearchParams({
    host: link.host,
    port: String(link.port),
    token: Buffer.concat([Buffer.from(link.token.id, "hex"), link.token.secret]).toString(
      "base64url",
    ),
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
  const host = url.searchParams.get("host");
  const port = Number(url.searchParams.get("port"));
  const token = Buffer.from(url.searchParams.get("token") ?? "", "base64url");
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("The pairing link is incomplete.");
  }
  if (token.length !== PAIRING_TOKEN_ID_BYTES + PAIRING_SECRET_BYTES) {
    throw new Error("The pairing link's token is malformed.");
  }
  return {
    host,
    port,
    token: {
      id: token.subarray(0, PAIRING_TOKEN_ID_BYTES).toString("hex"),
      secret: token.subarray(PAIRING_TOKEN_ID_BYTES),
    },
  };
}
