import type { ServerEntry } from "@agentforge/common/ipc";

/** How a server's connection reads in a list: a status dot and a word. */
export function serverStatusView(server: ServerEntry): { dot: string; label: string } {
  switch (server.status) {
    case "connected": {
      return { dot: "status-dot-done", label: "Connected" };
    }
    case "connecting": {
      return { dot: "status-dot-waiting", label: "Connecting…" };
    }
    case "disconnected": {
      return { dot: "status-dot-error", label: "Offline" };
    }
  }
}
