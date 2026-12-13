/**
 * The server bundle, shared by this package's build and the desktop app's, which ships the
 * same server inside the app.
 */

import { join } from "node:path";
import { build, type BuildOptions } from "esbuild";

const packageRoot = join(import.meta.dirname, "..");
const repoRoot = join(packageRoot, "../..");

/**
 * CommonJS dependencies (vscode-jsonrpc) `require()` Node builtins, which an ESM bundle
 * cannot do; esbuild's shim uses a `require` in scope when there is one.
 */
export const REQUIRE_SHIM =
  'import { createRequire as __agentforgeCreateRequire } from "node:module";\n' +
  "const require = __agentforgeCreateRequire(import.meta.url);";

const shared = {
  banner: { js: REQUIRE_SHIM },
  bundle: true,
  external: ["electron", "node-pty"],
  logLevel: "warning",
  metafile: true,
  platform: "node",
  sourcemap: "linked",
  target: "node24",
  // Both bundles contain import.meta and top-level await, which are parse errors in CJS.
  format: "esm",
} satisfies BuildOptions;

export async function buildServer(outDir: string): Promise<void> {
  const results = await Promise.all([
    build({
      ...shared,
      // The bundle is the `agentforge-server` bin.
      banner: { js: `#!/usr/bin/env node\n${REQUIRE_SHIM}` },
      entryPoints: [join(packageRoot, "src/main.ts")],
      outfile: join(outDir, "server.js"),
    }),
    // claude-agent-acp only ships a stdio server, so it runs as a child process. Its entry
    // is addressed by file path because the package's exports map does not expose it.
    build({
      ...shared,
      entryPoints: [
        {
          in: join(repoRoot, "node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js"),
          out: "claude-agent-acp",
        },
      ],
      outdir: outDir,
    }),
  ]);
  for (const result of results) {
    for (const [path, output] of Object.entries(result.metafile.outputs)) {
      console.log(`build-server: ${path} (${(output.bytes / 1024).toFixed(1)} kB)`);
    }
  }
}
