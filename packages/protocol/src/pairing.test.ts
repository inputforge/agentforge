import { describe, expect, it } from "vitest";

import { generateKeyPair } from "./noise.ts";
import { createPairingToken, formatPairingLink, parsePairingLink } from "./pairing.ts";

describe("pairing links", () => {
  const link = {
    host: "192.168.64.2",
    port: 7420,
    serverKey: generateKeyPair().publicKey,
    token: createPairingToken(),
  };
  const text = formatPairingLink(link);

  it("round-trips", () => {
    expect(parsePairingLink(text)).toEqual(link);
  });

  it("finds the link inside pasted CLI output", () => {
    const pasted = `  remote: 0.0.0.0:7420\n${text}\nValid once, until 8:31 AM.`;
    expect(parsePairingLink(pasted)).toEqual(link);
  });

  it("rejects text without a link", () => {
    expect(() => parsePairingLink("https://example.com/pair?x=1")).toThrow("Not a pairing link.");
  });
});
