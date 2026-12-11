/**
 * Native OS notifications for agent lifecycle events.
 *
 * Agents run unattended: permission requests are answered automatically, so they never
 * block on you. That only works if the app can reach you when you are not looking at it.
 *
 * Deliberately not on the wire protocol: a server may be on another machine and cannot
 * reach this desktop's notification centre. It broadcasts a `notification` event like any
 * other, and main taps every server's events on their way to the renderer
 * (`main.ts`'s `reactToEvent`).
 */

import { Notification, type BrowserWindow } from "electron";

import type { NotificationPayload, NotificationType } from "@agentforge/common/types";
import { createLogger } from "./logger.ts";

const log = createLogger("os-notifications");

/**
 * Which notifications are worth interrupting the OS for.
 *
 * `agent-done` and `error` are the terminal outcomes of unattended work — the two things
 * you left the room expecting. `info` is chatter. `rebase-conflict` is emitted by the
 * renderer when you click REBASE, so you are already looking at the app.
 */
const NOTIFIABLE: ReadonlySet<NotificationType> = new Set<NotificationType>([
  "agent-done",
  "error",
]);

function titleFor(type: NotificationType): string {
  return type === "error" ? "Agent failed" : "Agent is waiting for you";
}

/**
 * Show `payload` as an OS notification, unless the user is already looking at the app.
 *
 * The focus gate is the whole point: an OS banner while you are staring at the window
 * duplicates the in-app toast, which is the behaviour users file bugs about. `isFocused()`
 * is already false when the window is minimised or hidden, so no blur/focus listeners are
 * needed — querying at emit time is sufficient and stateless.
 *
 * A null `window` means the window does not exist yet (the backend starts before it, so a
 * resumed agent can fail this early). That is the most unfocused a window can be, so it
 * notifies.
 */
export function notifyIfUnfocused(
  payload: NotificationPayload,
  window: BrowserWindow | null,
  onClick: (threadId: string) => void,
): void {
  if (!NOTIFIABLE.has(payload.type)) {
    return;
  }
  if (window !== null && !window.isDestroyed() && window.isFocused()) {
    return;
  }
  if (!Notification.isSupported()) {
    log.debug("OS notifications unsupported; skipping", { type: payload.type });
    return;
  }

  const notification = new Notification({
    body: payload.message,
    title: titleFor(payload.type),
  });

  const { threadId } = payload;
  if (threadId !== undefined) {
    notification.on("click", () => {
      onClick(threadId);
    });
  }

  notification.show();
  log.debug("shown", { hasThread: threadId !== undefined, type: payload.type });
}
