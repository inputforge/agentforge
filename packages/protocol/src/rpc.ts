/**
 * JSON-RPC 2.0 over a byte stream, with LSP-style `Content-Length` framing
 * (vscode-jsonrpc). The contract's methods are requests, named as in
 * `@agentforge/common/rpc` with positional params; server pushes are notifications.
 *
 * Messages are MessagePack rather than JSON text, so a `Uint8Array` anywhere in a
 * payload (an uploaded file) travels as raw bytes instead of base64.
 */

import type { Duplex } from "node:stream";

import { decode, encode } from "@msgpack/msgpack";
import {
  createMessageConnection,
  ErrorCodes,
  type Message,
  type MessageConnection,
  ParameterStructures,
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-jsonrpc/node";

export type { MessageConnection };

/** Notifications and housekeeping requests outside the contract. */
export const WIRE = {
  /** Server → client: a `ServerEvent`. */
  event: "event",
  /** Client → server: the only request a pairing connection may make. */
  pairComplete: "pair.complete",
  /** Client → server: liveness; answered with nothing. */
  ping: "ping",
  ptyData: "pty/data",
  ptyExit: "pty/exit",
  ptyResize: "pty/resize",
  ptySubscribe: "pty/subscribe",
  ptyUnsubscribe: "pty/unsubscribe",
  ptyWrite: "pty/write",
} as const;

/** What a pairing connection returns: the device's own credentials. */
export interface PairingResult {
  serverId: string;
  serverName: string;
  deviceId: string;
  /** base64url, 32 bytes. */
  secret: string;
}

const MSGPACK = "application/msgpack";

// `ignoreUndefined` drops absent fields, as JSON would, instead of sending them as nil.
const encoder = {
  encode: (message: Message) => Promise.resolve(encode(message, { ignoreUndefined: true })),
  name: MSGPACK,
};

const decoder = {
  decode: (bytes: Uint8Array) => Promise.resolve(decode(bytes) as Message),
  name: MSGPACK,
};

export function openRpc(stream: Duplex): MessageConnection {
  const connection = createMessageConnection(
    new StreamMessageReader(stream, { contentTypeDecoder: decoder }),
    new StreamMessageWriter(stream, { contentTypeEncoder: encoder }),
  );
  // The transport closing ends the connection; a dispose is the other direction.
  stream.once("close", () => connection.dispose());
  connection.onDispose(() => stream.destroy());
  connection.listen();
  return connection;
}

/**
 * Drops trailing `undefined` arguments. An `undefined` array element is encoded as
 * nil, so an omitted optional parameter would reach the handler as `null`, a value a
 * caller may mean (`server.setRemoteAccess(null)`), instead of being absent.
 */
export function trimOmitted(args: unknown[]): unknown[] {
  let end = args.length;
  while (end > 0 && args[end - 1] === undefined) {
    end -= 1;
  }
  return end === args.length ? args : args.slice(0, end);
}

/** Positional params always: a lone object argument would otherwise be sent by name. */
export function request(
  connection: MessageConnection,
  method: string,
  args: unknown[],
): Promise<unknown> {
  return connection.sendRequest(method, ParameterStructures.byPosition, ...trimOmitted(args));
}

export function notify(connection: MessageConnection, method: string, args: unknown[]): void {
  void connection.sendNotification(method, ParameterStructures.byPosition, ...args).catch(() => {
    // The connection is closing; its close handler reports that.
  });
}

/** A request's params as an argument list, whichever structure the peer used. */
export function argsOf(params: unknown): unknown[] {
  if (params === undefined) {
    return [];
  }
  return Array.isArray(params) ? params : [params];
}

/** A request the connection does not offer: reported to the caller as MethodNotFound. */
export class UnknownMethodError extends Error {
  constructor(method: string) {
    super(`unknown method: ${method}`);
  }
}

/**
 * Answers every request with `handle`. A thrown error reaches the caller as its own
 * message; vscode-jsonrpc would otherwise wrap it in "Request x failed with message: ...".
 */
export function serveRequests(
  connection: MessageConnection,
  handle: (method: string, args: unknown[]) => unknown,
): void {
  connection.onRequest(async (method, params) => {
    try {
      return await handle(method, argsOf(params));
    } catch (error) {
      if (error instanceof UnknownMethodError) {
        throw new ResponseError(ErrorCodes.MethodNotFound, error.message);
      }
      throw new ResponseError(
        ErrorCodes.InternalError,
        error instanceof Error ? error.message : String(error),
      );
    }
  });
}
