/**
 * Device secrets at rest, sealed with the OS keychain through Electron's safeStorage.
 *
 * Where no keychain is reachable (a Linux session without a secret service) the secret is
 * kept as is: `servers.json` is mode 0600 either way, and refusing to pair at all would
 * protect nothing the file mode does not.
 */

import { safeStorage } from "electron";

import type { SecretBox } from "./serverRegistry.ts";

const SEALED = "sealed:";
const PLAIN = "plain:";

export const keychainSecretBox: SecretBox = {
  open(stored) {
    if (stored.startsWith(SEALED)) {
      return safeStorage.decryptString(Buffer.from(stored.slice(SEALED.length), "base64"));
    }
    if (stored.startsWith(PLAIN)) {
      return stored.slice(PLAIN.length);
    }
    throw new Error("A saved server's credentials are unreadable; pair with it again.");
  },
  seal(secret) {
    return safeStorage.isEncryptionAvailable()
      ? SEALED + safeStorage.encryptString(secret).toString("base64")
      : PLAIN + secret;
  },
};
