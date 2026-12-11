/**
 * Bundle the headless server: out/server.js plus the claude-agent-acp adapter beside it,
 * where `claudeAcpChannel.ts` looks for it.
 *
 * node-pty stays external because a native addon cannot be inlined; run the bundle from a
 * checkout with `npm install` done, or ship node-pty next to it.
 */

import { rm } from "node:fs/promises";
import { join } from "node:path";

import { buildServer } from "./bundle.ts";

const packageRoot = join(import.meta.dirname, "..");
const outDir = join(packageRoot, "out");

await rm(outDir, { force: true, recursive: true });
await buildServer(outDir);
