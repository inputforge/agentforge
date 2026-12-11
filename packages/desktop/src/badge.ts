/**
 * Dock badge showing how much work is waiting on you.
 *
 * The counterpart to OS notifications: a notification is a one-shot interruption you can
 * miss, so it cannot be the only signal. The badge is the durable one — it is still there
 * when you come back an hour later, and it is the only reason the in-app toast is allowed
 * to keep auto-dismissing after 5s.
 *
 * Derived from thread state on every relevant event, so it self-corrects: open a thread
 * that finished, and it drops on its own.
 */

import { app } from "electron";

import { countNeedsAttention } from "@agentforge/common/attention";
import type { IpcHandlers } from "@agentforge/common/ipc";
import { createLogger } from "./logger.ts";

const log = createLogger("badge");

/**
 * Recompute the badge from current state, through the same handler the renderer calls, so
 * the counting rule (`countNeedsAttention`, in `common/`) has one definition.
 *
 * `setBadgeCount` is macOS/Linux; on Windows it no-ops. Passing 0 clears it.
 */
export async function refreshBadge(handlers: IpcHandlers): Promise<void> {
  try {
    const threads = await handlers["threads.list"]();
    const count = countNeedsAttention(threads);
    app.setBadgeCount(count);
    log.debug("badge set", { count, threads: threads.length });
  } catch (error) {
    // A badge is never worth failing a real operation over: this runs off the back of
    // every outgoing event, so a throw here would poison the push path itself.
    log.warn("could not refresh badge:", error);
  }
}
