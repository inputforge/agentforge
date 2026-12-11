/**
 * What travels over a connection between a client (the desktop app) and a server.
 *
 * Deliberately untyped at the method level: the method surface lives in
 * `@agentforge/common/rpc`, and both ends check names and arguments against it there.
 */

export type ClientMessage =
  | { t: "call"; id: number; method: string; args: unknown[] }
  | { t: "pty.subscribe"; session: string }
  | { t: "pty.unsubscribe"; session: string }
  | { t: "pty.write"; session: string; data: string }
  | { t: "pty.resize"; session: string; cols: number; rows: number }
  | { t: "ping"; id: number };

export type ServerMessage =
  | { t: "reply"; id: number; ok: true; value: unknown }
  | { t: "reply"; id: number; ok: false; error: string }
  | { t: "event"; event: unknown }
  | { t: "pty.data"; session: string; data: string }
  | { t: "pty.exit"; session: string; code: number }
  | { t: "pong"; id: number };

export type WireMessage = ClientMessage | ServerMessage;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const isInt = (value: unknown): value is number => Number.isSafeInteger(value);

/** Validates a message from a client. Returns null for anything malformed. */
export function parseClientMessage(value: unknown): ClientMessage | null {
  if (!isRecord(value)) {
    return null;
  }
  switch (value.t) {
    case "call": {
      return isInt(value.id) && isString(value.method) && Array.isArray(value.args)
        ? { args: value.args, id: value.id, method: value.method, t: "call" }
        : null;
    }
    case "pty.subscribe":
    case "pty.unsubscribe": {
      return isString(value.session) ? { session: value.session, t: value.t } : null;
    }
    case "pty.write": {
      return isString(value.session) && isString(value.data)
        ? { data: value.data, session: value.session, t: "pty.write" }
        : null;
    }
    case "pty.resize": {
      return isString(value.session) && isInt(value.cols) && isInt(value.rows)
        ? { cols: value.cols, rows: value.rows, session: value.session, t: "pty.resize" }
        : null;
    }
    case "ping": {
      return isInt(value.id) ? { id: value.id, t: "ping" } : null;
    }
    default: {
      return null;
    }
  }
}

/** Validates a message from a server. Returns null for anything malformed. */
export function parseServerMessage(value: unknown): ServerMessage | null {
  if (!isRecord(value)) {
    return null;
  }
  switch (value.t) {
    case "reply": {
      if (!isInt(value.id)) {
        return null;
      }
      if (value.ok === true) {
        return { id: value.id, ok: true, t: "reply", value: value.value };
      }
      return value.ok === false && isString(value.error)
        ? { error: value.error, id: value.id, ok: false, t: "reply" }
        : null;
    }
    case "event": {
      return "event" in value ? { event: value.event, t: "event" } : null;
    }
    case "pty.data": {
      return isString(value.session) && isString(value.data)
        ? { data: value.data, session: value.session, t: "pty.data" }
        : null;
    }
    case "pty.exit": {
      return isString(value.session) && isInt(value.code)
        ? { code: value.code, session: value.session, t: "pty.exit" }
        : null;
    }
    case "pong": {
      return isInt(value.id) ? { id: value.id, t: "pong" } : null;
    }
    default: {
      return null;
    }
  }
}
