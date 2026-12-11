/**
 * Which devices may connect, and the one-time invitations that let new ones pair.
 */

import {
  createPairingToken,
  encodeKey,
  fingerprint,
  formatPairingLink,
  type Identity,
} from "@agentforge/protocol";
import type { PairedDevice, PairingInvite } from "@agentforge/common/rpc";
import { deviceStmts, pairingTokenStmts } from "../db/index.ts";

/** Long enough to copy a link to another machine, short enough that a leaked one goes stale. */
export const PAIRING_TTL_MS = 10 * 60 * 1000;

export class DeviceService {
  constructor(
    private readonly identity: Identity,
    private readonly isConnected: (deviceId: string) => boolean,
  ) {}

  /** The device id for a paired key, or null if the key is not paired. */
  pairedId(publicKey: Buffer): string | null {
    return deviceStmts.byPublicKey(encodeKey(publicKey))?.id ?? null;
  }

  pair(publicKey: Buffer, name: string): string {
    const id = fingerprint(publicKey);
    const now = Date.now();
    deviceStmts.insert({
      id,
      lastSeenAt: now,
      name: name.trim() || "Unnamed device",
      pairedAt: now,
      publicKey: encodeKey(publicKey),
    });
    return id;
  }

  touch(id: string): void {
    deviceStmts.touch(id, Date.now());
  }

  list(): PairedDevice[] {
    return deviceStmts.list().map((row) => ({
      connected: this.isConnected(row.id),
      id: row.id,
      lastSeenAt: row.lastSeenAt,
      name: row.name,
      pairedAt: row.pairedAt,
    }));
  }

  revoke(id: string): void {
    if (!deviceStmts.delete(id)) {
      throw new Error("No paired device with that id.");
    }
  }

  invite(host: string, port: number): PairingInvite {
    if (!host.trim()) {
      throw new Error("Enter the address other devices use to reach this server.");
    }
    const token = createPairingToken();
    const expiresAt = Date.now() + PAIRING_TTL_MS;
    pairingTokenStmts.insert(token.id.toString("hex"), token.secret.toString("hex"), expiresAt);
    return {
      expiresAt,
      link: formatPairingLink({
        host: host.trim(),
        port,
        serverKey: this.identity.keyPair.publicKey,
        token,
      }),
    };
  }

  redeem(tokenId: Buffer): Buffer | null {
    const secret = pairingTokenStmts.redeem(tokenId.toString("hex"), Date.now());
    return secret === null ? null : Buffer.from(secret, "hex");
  }
}
