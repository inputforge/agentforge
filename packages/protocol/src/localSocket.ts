import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** sun_path is 104 bytes on macOS and 108 on Linux, including the terminator. */
const MAX_UNIX_SOCKET_PATH = 100;

/**
 * Where the server for `dataDir` listens for local clients.
 *
 * Inside the data directory, which only the user can open, unless that path is too long
 * for a Unix socket; then in the per-user temp directory, named after the data directory
 * so two servers never collide. Windows uses a named pipe.
 */
export function localSocketPath(dataDir: string): string {
  const tag = createHash("sha256").update(dataDir).digest("hex").slice(0, 16);
  if (process.platform === "win32") {
    return `\\\\.\\pipe\\agentforge-${tag}`;
  }
  const inDataDir = join(dataDir, "server.sock");
  return Buffer.byteLength(inDataDir) <= MAX_UNIX_SOCKET_PATH
    ? inDataDir
    : join(tmpdir(), `agentforge-${tag}.sock`);
}
