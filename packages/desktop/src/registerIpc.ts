/**
 * Main-side IPC dispatch: the only door between the renderer and the servers.
 *
 * The renderer is untrusted input, even in Electron: a compromised renderer, or a script
 * injected through agent-authored markdown, can send arbitrary payloads on these channels.
 * Method names are checked against the contracts' allowlists before anything is dispatched,
 * and every PTY payload is type-checked.
 */

import { ipcMain } from "electron";

import {
  CLIENT_METHOD_NAMES,
  type ClientMethod,
  IPC_CLIENT,
  IPC_INVOKE,
  IPC_PTY_RESIZE,
  IPC_PTY_SUBSCRIBE,
  IPC_PTY_UNSUBSCRIBE,
  IPC_PTY_WRITE,
} from "@agentforge/common/ipc";
import { SERVER_METHOD_NAMES, type ServerMethod } from "@agentforge/common/rpc";
import { failure, type IpcReply } from "./ipcEnvelope.ts";
import { createLogger } from "./logger.ts";

const log = createLogger("ipc");

/** Structural, so the dispatch can be exercised with a stub. */
export interface IpcTarget {
  call(serverId: string, method: string, args: unknown[]): Promise<unknown>;
  client: Record<ClientMethod, (...args: never[]) => unknown>;
  pty: {
    subscribe(serverId: string, sessionId: string): void;
    unsubscribe(serverId: string, sessionId: string): void;
    write(serverId: string, sessionId: string, data: string): void;
    resize(serverId: string, sessionId: string, cols: number, rows: number): void;
  };
}

async function reply(label: string, work: () => unknown): Promise<IpcReply> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    // Returned, never thrown: Electron would rewrite a thrown message to "Error invoking
    // remote method …", and the renderer shows `.message` raw. See ipcEnvelope.ts.
    log.warn(`${label} failed:`, error instanceof Error ? error.message : error);
    return failure(error);
  }
}

const isString = (value: unknown): value is string => typeof value === "string";

export function registerIpc(target: IpcTarget): void {
  ipcMain.handle(
    IPC_INVOKE,
    (_event, serverId: unknown, method: unknown, args: unknown): Promise<IpcReply> => {
      if (!isString(serverId) || !isString(method) || !Array.isArray(args)) {
        return Promise.resolve({ error: "malformed call", ok: false });
      }
      if (
        method === "projects.prepare" ||
        method.startsWith("fleet.") ||
        !SERVER_METHOD_NAMES.includes(method as ServerMethod)
      ) {
        log.warn(`rejected unknown server method: ${method}`);
        return Promise.resolve({ error: `unknown method: ${method}`, ok: false });
      }
      return reply(method, () => target.call(serverId, method, args));
    },
  );

  ipcMain.handle(IPC_CLIENT, (_event, method: unknown, args: unknown): Promise<IpcReply> => {
    if (!isString(method) || !CLIENT_METHOD_NAMES.includes(method as ClientMethod)) {
      log.warn(`rejected unknown client method: ${String(method)}`);
      return Promise.resolve({ error: `unknown method: ${String(method)}`, ok: false });
    }
    if (!Array.isArray(args)) {
      return Promise.resolve({ error: "args must be an array", ok: false });
    }
    const handler = target.client[method as ClientMethod] as (...a: unknown[]) => unknown;
    return reply(method, () => handler(...args));
  });

  // PTY traffic is fire-and-forget: keystrokes must not pay a round trip.
  ipcMain.on(IPC_PTY_SUBSCRIBE, (_event, serverId: unknown, sessionId: unknown) => {
    if (isString(serverId) && isString(sessionId)) {
      target.pty.subscribe(serverId, sessionId);
    }
  });

  ipcMain.on(IPC_PTY_UNSUBSCRIBE, (_event, serverId: unknown, sessionId: unknown) => {
    if (isString(serverId) && isString(sessionId)) {
      target.pty.unsubscribe(serverId, sessionId);
    }
  });

  ipcMain.on(IPC_PTY_WRITE, (_event, serverId: unknown, sessionId: unknown, data: unknown) => {
    if (isString(serverId) && isString(sessionId) && isString(data)) {
      target.pty.write(serverId, sessionId, data);
    }
  });

  ipcMain.on(
    IPC_PTY_RESIZE,
    (_event, serverId: unknown, sessionId: unknown, cols: unknown, rows: unknown) => {
      // Non-integer or non-positive dimensions reach ioctl(TIOCSWINSZ) and can wedge the
      // pty; the server checks again, but there is no reason to send them.
      if (
        isString(serverId) &&
        isString(sessionId) &&
        Number.isInteger(cols) &&
        Number.isInteger(rows) &&
        (cols as number) > 0 &&
        (rows as number) > 0
      ) {
        target.pty.resize(serverId, sessionId, cols as number, rows as number);
      }
    },
  );
}
