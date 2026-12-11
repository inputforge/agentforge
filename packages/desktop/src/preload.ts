/**
 * The only thing the renderer can see.
 *
 * Exposes exactly `AgentForgeBridge` (packages/common/src/ipc.ts) under `window.agentforge`
 * and nothing else — no raw `ipcRenderer`, no `require`, no Node globals. Runs
 * sandboxed (`sandbox: true` in window.ts), so this must stay CJS: Electron's ESM
 * preload support requires `sandbox: false`.
 *
 * Every listener registered here is tracked and genuinely removed on unsubscribe.
 * The renderer subscribes from `useEffect`, which under StrictMode + HMR mounts,
 * unmounts and remounts repeatedly; leaking a listener per mount would replay PTY
 * output into dead React trees and grow without bound across a dev session.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import {
  BRIDGE_KEY,
  type ClientArgs,
  type ClientEvent,
  type ClientMethod,
  type ClientResult,
  IPC_CLIENT,
  IPC_CLIENT_EVENT,
  IPC_EVENT,
  IPC_INVOKE,
  IPC_PTY_DATA,
  IPC_PTY_EXIT,
  IPC_PTY_RESIZE,
  IPC_PTY_SUBSCRIBE,
  IPC_PTY_UNSUBSCRIBE,
  IPC_PTY_WRITE,
  type AgentForgeBridge,
} from "@agentforge/common/ipc";
import type { ServerArgs, ServerEvent, ServerMethod, ServerResult } from "@agentforge/common/rpc";
import { isIpcReply } from "./ipcEnvelope.ts";

/**
 * Main never throws across the boundary; it returns an envelope, because Electron would
 * rewrite the message to "Error invoking remote method …". The renderer prints `.message`
 * raw, so unwrap here and re-throw a clean Error. See ipcEnvelope.ts.
 */
async function unwrap(label: string, pending: Promise<unknown>): Promise<unknown> {
  const reply = await pending;
  if (!isIpcReply(reply)) {
    throw new Error(`malformed IPC reply for ${label}`);
  }
  if (!reply.ok) {
    // Only the message is set: contextBridge rebuilds this Error in the renderer's world
    // and discards `.name` and any custom property. See ipcEnvelope.ts.
    throw new Error(reply.error);
  }
  return reply.value;
}

function listen<A extends unknown[]>(channel: string, listener: (...args: A) => void): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]): void => {
    listener(...(args as A));
  };
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bridge: AgentForgeBridge = {
  async client<M extends ClientMethod>(
    method: M,
    ...args: ClientArgs<M>
  ): Promise<ClientResult<M>> {
    return (await unwrap(method, ipcRenderer.invoke(IPC_CLIENT, method, args))) as ClientResult<M>;
  },

  async invoke<M extends ServerMethod>(
    serverId: string,
    method: M,
    ...args: ServerArgs<M>
  ): Promise<ServerResult<M>> {
    return (await unwrap(
      method,
      ipcRenderer.invoke(IPC_INVOKE, serverId, method, args),
    )) as ServerResult<M>;
  },

  onClientEvent(listener: (event: ClientEvent) => void): () => void {
    return listen(IPC_CLIENT_EVENT, listener);
  },

  onEvent(listener: (serverId: string, event: ServerEvent) => void): () => void {
    return listen(IPC_EVENT, listener);
  },

  pty: {
    subscribe(
      serverId: string,
      sessionId: string,
      onData: (data: string) => void,
      onExit: (code: number) => void,
    ): () => void {
      // Both channels carry every session of every server, so each listener filters.
      const offData = listen(IPC_PTY_DATA, (server: string, id: string, data: string) => {
        if (server === serverId && id === sessionId) {
          onData(data);
        }
      });
      const offExit = listen(IPC_PTY_EXIT, (server: string, id: string, code: number) => {
        if (server === serverId && id === sessionId) {
          onExit(code);
        }
      });

      // Register listeners BEFORE subscribing: the server replays scrollback on
      // subscribe, and a reply that races the listener would drop the history.
      ipcRenderer.send(IPC_PTY_SUBSCRIBE, serverId, sessionId);

      let unsubscribed = false;
      return () => {
        // Idempotent: React can call the same cleanup more than once, and a second
        // unsubscribe must not decrement main's refcount twice.
        if (unsubscribed) {
          return;
        }
        unsubscribed = true;
        offData();
        offExit();
        ipcRenderer.send(IPC_PTY_UNSUBSCRIBE, serverId, sessionId);
      };
    },

    resize(serverId: string, sessionId: string, cols: number, rows: number): void {
      ipcRenderer.send(IPC_PTY_RESIZE, serverId, sessionId, cols, rows);
    },

    write(serverId: string, sessionId: string, data: string): void {
      ipcRenderer.send(IPC_PTY_WRITE, serverId, sessionId, data);
    },
  },
};

contextBridge.exposeInMainWorld(BRIDGE_KEY, bridge);
