/**
 * The server's push paths: app events to every connected client, and PTY output to the
 * clients attached to each session.
 *
 * Services call `broadcastNotification`; the connection hub installs the sink. Nothing here
 * knows how many clients there are or how they are connected.
 */

import type { ServerEvent } from "@agentforge/common/rpc";
import { logger } from "../lib/logger.ts";
import { shellSessionManager } from "../services/ShellSessionManager.ts";

export type EventSink = (event: ServerEvent) => void;

/** Where one client receives a PTY's output. */
export interface PtySink {
  data(sessionId: string, data: string): void;
  exit(sessionId: string, exitCode: number): void;
}

const log = logger.child("broadcast");

let eventSink: EventSink | null = null;

export function initBroadcast(sink: EventSink): void {
  eventSink = sink;
}

/** Detach the sink. Events become no-ops, as they are with no client connected. */
export function resetBroadcast(): void {
  eventSink = null;
}

export function broadcastNotification(event: ServerEvent): void {
  if (!eventSink) {
    log.debug("dropped event, no sink attached", { type: event.type });
    return;
  }
  eventSink(event);
}

// ─── Shell sessions ───────────────────────────────────────────────────────────

const SCROLLBACK_LIMIT = 600;
const MAX_DIMENSION = 1000;

interface LiveSession {
  scrollback: string[];
  sinks: Set<PtySink>;
}

const sessions = new Map<string, LiveSession>();

/**
 * A PTY that dies must announce itself, or the terminal reconnects forever onto a dead
 * session and sits blank.
 */
function handleShellExit(sessionId: string, exitCode: number): void {
  const session = sessions.get(sessionId);
  sessions.delete(sessionId);
  for (const sink of session?.sinks ?? []) {
    sink.data(sessionId, `\r\n[process exited with code ${exitCode}]\r\n`);
    sink.exit(sessionId, exitCode);
  }
}

export function spawnShellSession(sessionId: string, cwd: string): void {
  const session: LiveSession = { scrollback: [], sinks: new Set() };
  sessions.set(sessionId, session);
  shellSessionManager.spawn(sessionId, cwd, handleShellExit);
  // Scrollback is kept from the first byte, not from the first subscriber, so a terminal
  // that attaches late (or a second client) still sees the prompt.
  shellSessionManager.subscribe(sessionId)?.on("data", (data: string) => {
    session.scrollback.push(data);
    if (session.scrollback.length > SCROLLBACK_LIMIT) {
      session.scrollback.splice(0, session.scrollback.length - SCROLLBACK_LIMIT);
    }
    for (const sink of session.sinks) {
      sink.data(sessionId, data);
    }
  });
}

export function killShellSession(sessionId: string): void {
  sessions.delete(sessionId);
  shellSessionManager.kill(sessionId);
}

export function killAllShellSessions(): void {
  for (const sessionId of Array.from(sessions.keys())) {
    killShellSession(sessionId);
  }
}

/** Replays scrollback to `sink`, then streams. Re-subscribing the same sink is harmless. */
export function subscribeShell(sessionId: string, sink: PtySink): void {
  const session = sessions.get(sessionId);
  if (!session) {
    // Exited before the terminal attached, or the id is unknown. Say so rather than
    // leaving the terminal blank and reconnecting.
    sink.data(sessionId, "\r\n[session unavailable]\r\n");
    sink.exit(sessionId, 1);
    return;
  }
  for (const chunk of session.scrollback) {
    sink.data(sessionId, chunk);
  }
  session.sinks.add(sink);
}

export function unsubscribeShell(sessionId: string, sink: PtySink): void {
  sessions.get(sessionId)?.sinks.delete(sink);
}

/** Detaches `sink` from every session, when its client disconnects. */
export function unsubscribeAllShells(sink: PtySink): void {
  for (const session of sessions.values()) {
    session.sinks.delete(sink);
  }
}

export function writeShell(sessionId: string, data: string): void {
  if (sessions.has(sessionId)) {
    shellSessionManager.write(sessionId, data);
  }
}

export function resizeShell(sessionId: string, cols: number, rows: number): void {
  // Non-positive or absurd dimensions reach ioctl(TIOCSWINSZ) and can wedge the pty.
  const valid = (n: number) => Number.isInteger(n) && n > 0 && n <= MAX_DIMENSION;
  if (sessions.has(sessionId) && valid(cols) && valid(rows)) {
    shellSessionManager.resize(sessionId, cols, rows);
  }
}
