/**
 * The contract between the renderer and Electron main.
 *
 * Main is a router: it owns a connection to every server the app knows (the local one it
 * starts, and remote ones it paired with) and forwards each renderer call to the server it
 * names. Main also answers a few methods itself: the server list, pairing, and OS dialogs.
 *
 * The renderer reaches all of it through the preload bridge, never through Node.
 */

import type { ServerArgs, ServerEvent, ServerMethod, ServerResult } from "./rpc.ts";
import type { PromptAttachment } from "./types.ts";

// ─── Channels ─────────────────────────────────────────────────────────────────

/** Renderer → main, a server call. Payload: [serverId, ServerMethod, unknown[]]. */
export const IPC_INVOKE = "af:invoke";
/** Renderer → main, a call main answers itself. Payload: [ClientMethod, unknown[]]. */
export const IPC_CLIENT = "af:client";
/** Main → renderer, a server's event. Payload: [serverId, ServerEvent]. */
export const IPC_EVENT = "af:event";
/** Main → renderer, an app event. Payload: ClientEvent. */
export const IPC_CLIENT_EVENT = "af:client-event";
/** Main → renderer, PTY output. Payload: [serverId, sessionId, string]. */
export const IPC_PTY_DATA = "af:pty:data";
/** Main → renderer, PTY ended. Payload: [serverId, sessionId, exitCode]. */
export const IPC_PTY_EXIT = "af:pty:exit";
/** Renderer → main, fire-and-forget keystrokes. Payload: [serverId, sessionId, string]. */
export const IPC_PTY_WRITE = "af:pty:write";
/** Renderer → main, fire-and-forget. Payload: [serverId, sessionId, cols, rows]. */
export const IPC_PTY_RESIZE = "af:pty:resize";
/** Renderer → main, attach and replay scrollback. Payload: [serverId, sessionId]. */
export const IPC_PTY_SUBSCRIBE = "af:pty:subscribe";
/** Renderer → main, detach. Payload: [serverId, sessionId]. */
export const IPC_PTY_UNSUBSCRIBE = "af:pty:unsubscribe";

/** Name the preload bridge is exposed under on `window`. */
export const BRIDGE_KEY = "agentforge";

/** The server this app starts and supervises on its own machine. */
export const LOCAL_SERVER_ID = "local";

// ─── Servers, as the app sees them ────────────────────────────────────────────

export type ServerStatus = "connecting" | "connected" | "disconnected";

export interface ServerEntry {
  /** `LOCAL_SERVER_ID`, or the id a remote server reported when it paired. */
  id: string;
  name: string;
  kind: "local" | "remote";
  /** `host:port` of a remote server. */
  address: string | null;
  status: ServerStatus;
  /** Why it is not connected, when it is not. */
  error: string | null;
}

// ─── Events (main → renderer) ─────────────────────────────────────────────────

export type ClientEvent =
  | { type: "servers-updated"; servers: ServerEntry[] }
  /**
   * Open a thread, asked for by main rather than the user: a click on an OS notification.
   * Main focuses the window, then tells the renderer where to go, because routing lives in
   * the renderer.
   */
  | { type: "focus-thread"; serverId: string; threadId: string };

// ─── Methods main answers itself ──────────────────────────────────────────────

export interface ClientMethods {
  "servers.list": () => ServerEntry[];
  /** Pair with a server from its link and start using it. */
  "servers.pair": (link: string) => ServerEntry;
  /** Forget a remote server. The server keeps this device paired until it revokes it. */
  "servers.remove": (id: string) => void;
  /** Retry a disconnected server now rather than at its next backoff. */
  "servers.reconnect": (id: string) => void;
  /** The OS folder picker. Only meaningful for the local server, which shares this disk. */
  "dialogs.pickDirectory": () => string | null;
  /** The OS file picker; files bound for a remote server are uploaded to it. */
  "attachments.pick": (serverId: string) => PromptAttachment[];
}

export type ClientMethod = keyof ClientMethods;
export type ClientArgs<M extends ClientMethod> = Parameters<ClientMethods[M]>;
export type ClientResult<M extends ClientMethod> = Awaited<ReturnType<ClientMethods[M]>>;

export const CLIENT_METHOD_NAMES: readonly ClientMethod[] = [
  "attachments.pick",
  "dialogs.pickDirectory",
  "servers.list",
  "servers.pair",
  "servers.reconnect",
  "servers.remove",
] as const;

// ─── Bridge surface (what preload exposes on window) ───────────────────────────

export interface AgentForgeBridge {
  invoke<M extends ServerMethod>(
    serverId: string,
    method: M,
    ...args: ServerArgs<M>
  ): Promise<ServerResult<M>>;
  client<M extends ClientMethod>(method: M, ...args: ClientArgs<M>): Promise<ClientResult<M>>;
  /** Subscribe to every server's events. Returns an unsubscribe fn. */
  onEvent(listener: (serverId: string, event: ServerEvent) => void): () => void;
  onClientEvent(listener: (event: ClientEvent) => void): () => void;
  pty: {
    /** Attach to a session; its server replays scrollback first. Returns unsubscribe. */
    subscribe(
      serverId: string,
      sessionId: string,
      onData: (data: string) => void,
      onExit: (code: number) => void,
    ): () => void;
    write(serverId: string, sessionId: string, data: string): void;
    resize(serverId: string, sessionId: string, cols: number, rows: number): void;
  };
}
