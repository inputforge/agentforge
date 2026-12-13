/**
 * The client side of pairing: one connection on the link's secret that trades it for the
 * device's own credentials, then closes. The device reconnects with those.
 */

import { createHmac } from "node:crypto";

import type { PairingLink } from "./pairing.ts";
import { openRpc, type PairingResult, request, WIRE } from "./rpc.ts";
import { connectSecure } from "./transport.ts";

/** A pairing the client already holds for this address; it is replaced, not duplicated. */
export interface PreviousPairing {
  deviceId: string;
  secret: Buffer;
}

/** What `pair.complete` carries for a previous pairing. */
export interface PreviousPairingProof {
  deviceId: string;
  /** HMAC of the pairing token id under the old device secret, base64url. */
  proof: string;
}

/**
 * Proves the client holds a device's secret without sending it: the server at this
 * address may not be the one that issued it. Bound to the token, so it cannot be replayed.
 */
export function pairingProof(deviceSecret: Buffer, tokenId: string): string {
  return createHmac("sha256", deviceSecret)
    .update(`agentforge-repair:${tokenId}`)
    .digest("base64url");
}

export async function pairDevice(
  link: PairingLink,
  deviceName: string,
  previous: PreviousPairing | null,
): Promise<PairingResult> {
  const socket = await connectSecure({
    host: link.host,
    identity: { kind: "pair", tokenId: link.token.id },
    port: link.port,
    secret: link.token.secret,
  });
  const rpc = openRpc(socket);
  try {
    const proof: PreviousPairingProof | undefined =
      previous === null
        ? undefined
        : { deviceId: previous.deviceId, proof: pairingProof(previous.secret, link.token.id) };
    const result = (await request(rpc, WIRE.pairComplete, [
      deviceName,
      proof,
    ])) as Partial<PairingResult> | null;
    if (
      typeof result?.deviceId !== "string" ||
      typeof result.secret !== "string" ||
      typeof result.serverId !== "string" ||
      typeof result.serverName !== "string"
    ) {
      throw new Error("The server sent back an incomplete pairing.");
    }
    return result as PairingResult;
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error), { cause: error });
  } finally {
    rpc.dispose();
  }
}
