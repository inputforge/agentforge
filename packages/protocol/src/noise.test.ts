import { describe, expect, it } from "vitest";

import { generateKeyPair, HandshakeState, IK, keyPairFromPrivate, XXpsk3 } from "./noise.ts";
import fixture from "./noise.vectors.json" with { type: "json" };

interface Vector {
  protocol_name: string;
  init_prologue: string;
  init_psks?: string[];
  init_static: string;
  init_ephemeral: string;
  init_remote_static?: string;
  resp_prologue: string;
  resp_psks?: string[];
  resp_static: string;
  resp_ephemeral: string;
  handshake_hash: string;
  messages: { payload: string; ciphertext: string }[];
}

const hex = (value: string) => Buffer.from(value, "hex");
const patterns = { [IK.name]: IK, [XXpsk3.name]: XXpsk3 };

describe("noise vectors", () => {
  for (const vector of fixture.vectors as Vector[]) {
    it(vector.protocol_name, () => {
      const pattern = patterns[vector.protocol_name];
      const initiator = new HandshakeState({
        ephemeralKey: keyPairFromPrivate(hex(vector.init_ephemeral)),
        initiator: true,
        pattern,
        prologue: hex(vector.init_prologue),
        psk: vector.init_psks?.[0] ? hex(vector.init_psks[0]) : undefined,
        remoteStatic: vector.init_remote_static ? hex(vector.init_remote_static) : undefined,
        staticKey: keyPairFromPrivate(hex(vector.init_static)),
      });
      const responder = new HandshakeState({
        ephemeralKey: keyPairFromPrivate(hex(vector.resp_ephemeral)),
        initiator: false,
        pattern,
        prologue: hex(vector.resp_prologue),
        psk: vector.resp_psks?.[0] ? hex(vector.resp_psks[0]) : undefined,
        staticKey: keyPairFromPrivate(hex(vector.resp_static)),
      });

      let index = 0;
      for (; index < pattern.messages.length; index++) {
        const { payload, ciphertext } = vector.messages[index];
        const [writer, reader] = index % 2 === 0 ? [initiator, responder] : [responder, initiator];
        expect(writer.writeMessage(hex(payload)).toString("hex")).toBe(ciphertext);
        expect(reader.readMessage(hex(ciphertext)).toString("hex")).toBe(payload);
      }

      const i = initiator.complete();
      const r = responder.complete();
      expect(i.handshakeHash.toString("hex")).toBe(vector.handshake_hash);
      expect(r.handshakeHash.toString("hex")).toBe(vector.handshake_hash);

      // Transport messages keep alternating from where the handshake left off.
      for (; index < vector.messages.length; index++) {
        const { payload, ciphertext } = vector.messages[index];
        const fromInitiator = index % 2 === 0;
        const [send, receive] = fromInitiator ? [i.send, r.receive] : [r.send, i.receive];
        expect(send.encrypt(hex(payload)).toString("hex")).toBe(ciphertext);
        expect(receive.decrypt(hex(ciphertext)).toString("hex")).toBe(payload);
      }
    });
  }
});

describe("noise handshakes", () => {
  const prologue = Buffer.from("test");

  it("authenticates both static keys over IK", () => {
    const client = generateKeyPair();
    const server = generateKeyPair();
    const i = new HandshakeState({
      initiator: true,
      pattern: IK,
      prologue,
      remoteStatic: server.publicKey,
      staticKey: client,
    });
    const r = new HandshakeState({ initiator: false, pattern: IK, prologue, staticKey: server });
    r.readMessage(i.writeMessage());
    i.readMessage(r.writeMessage());
    expect(r.complete().remoteStatic.equals(client.publicKey)).toBe(true);
    expect(i.complete().remoteStatic.equals(server.publicKey)).toBe(true);
  });

  it("fails IK when the initiator pinned the wrong server key", () => {
    const i = new HandshakeState({
      initiator: true,
      pattern: IK,
      prologue,
      remoteStatic: generateKeyPair().publicKey,
      staticKey: generateKeyPair(),
    });
    const r = new HandshakeState({
      initiator: false,
      pattern: IK,
      prologue,
      staticKey: generateKeyPair(),
    });
    expect(() => r.readMessage(i.writeMessage())).toThrow("decryption failed");
  });

  it("fails XXpsk3 when the PSKs differ", () => {
    const i = new HandshakeState({
      initiator: true,
      pattern: XXpsk3,
      prologue,
      psk: Buffer.alloc(32, 1),
      staticKey: generateKeyPair(),
    });
    const r = new HandshakeState({
      initiator: false,
      pattern: XXpsk3,
      prologue,
      psk: Buffer.alloc(32, 2),
      staticKey: generateKeyPair(),
    });
    // psk3 mixes the PSK into the third message only, so the responder is the one to notice.
    r.readMessage(i.writeMessage());
    i.readMessage(r.writeMessage());
    expect(() => r.readMessage(i.writeMessage())).toThrow("decryption failed");
  });

  it("fails when the prologues differ", () => {
    const server = generateKeyPair();
    const i = new HandshakeState({
      initiator: true,
      pattern: IK,
      prologue: Buffer.from("a"),
      remoteStatic: server.publicKey,
      staticKey: generateKeyPair(),
    });
    const r = new HandshakeState({
      initiator: false,
      pattern: IK,
      prologue: Buffer.from("b"),
      staticKey: server,
    });
    expect(() => r.readMessage(i.writeMessage())).toThrow("decryption failed");
  });
});
