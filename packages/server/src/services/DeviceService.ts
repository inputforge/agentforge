/**
 * Which devices may connect, and the one-time invitations that let new ones pair.
 *
 * Each device holds its own 256-bit secret, issued when it pairs and used as its TLS PSK
 * from then on. The server keeps the secrets in full: a PSK handshake needs the key itself.
 */

import { timingSafeEqual } from "node:crypto";

import type { PairedDevice, PairingInvite } from "@agentforge/common/rpc";
import {
  createPairingToken,
  decodeSecret,
  encodeSecret,
  formatPairingLink,
  newId,
  newSecret,
  type PeerIdentity,
  pairingProof,
  type PreviousPairingProof,
} from "@agentforge/protocol";
import { deviceStmts, pairingTokenStmts } from "../db/index.ts";

/** Long enough to copy a link to another machine, short enough that a leaked one goes stale. */
export const PAIRING_TTL_MS = 10 * 60 * 1000;

export interface NewDevice {
  deviceId: string;
  secret: string;
}

export class DeviceService {
  constructor(private readonly isConnected: (deviceId: string) => boolean) {}

  /** The PSK for a handshake identity, or null to refuse it. */
  secretFor(identity: PeerIdentity): Buffer | null {
    const stored =
      identity.kind === "device"
        ? (deviceStmts.byId(identity.deviceId)?.secret ?? null)
        : pairingTokenStmts.peek(identity.tokenId, Date.now());
    return stored === null ? null : decodeSecret(stored);
  }

  /**
   * Uses up a pairing token and issues the device its own secret. Fails if the token was
   * redeemed or expired since its handshake.
   */
  completePairing(tokenId: string, name: unknown, previous: unknown): NewDevice {
    const deviceName = typeof name === "string" && name.trim() ? name.trim() : "Unnamed device";
    const secret = encodeSecret(newSecret());
    const deviceId = newId();
    const now = Date.now();
    const redeemed = pairingTokenStmts.redeem(
      tokenId,
      now,
      { id: deviceId, lastSeenAt: now, name: deviceName, pairedAt: now, secret },
      this.provenDevice(tokenId, previous),
    );
    if (!redeemed) {
      throw new Error("The pairing link has expired or was already used.");
    }
    return { deviceId, secret };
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
    pairingTokenStmts.insert(token.id, encodeSecret(token.secret), expiresAt);
    return { expiresAt, link: formatPairingLink({ host: host.trim(), port, token }) };
  }

  /**
   * The device a re-pairing client proves it already is, so it replaces that device rather
   * than leaving a stale one behind. Without the right secret it is simply a new device.
   */
  private provenDevice(tokenId: string, previous: unknown): string | null {
    if (typeof previous !== "object" || previous === null) {
      return null;
    }
    const { deviceId, proof } = previous as Partial<PreviousPairingProof>;
    if (typeof deviceId !== "string" || typeof proof !== "string") {
      return null;
    }
    const stored = deviceStmts.byId(deviceId)?.secret;
    if (stored === undefined) {
      return null;
    }
    const expected = Buffer.from(pairingProof(decodeSecret(stored), tokenId));
    const given = Buffer.from(proof);
    return expected.length === given.length && timingSafeEqual(expected, given) ? deviceId : null;
  }
}
