/**
 * Bundle Electron's main and preload.
 *
 * Bundling is mandatory: backend and common modules use explicit `.ts` imports,
 * and the shipped Electron runtime executes JavaScript rather than loose TypeScript.
 *
 * The main bundle and the claude-agent-acp bundle are ESM because the latter contains
 * import.meta expressions and top-level await, which are parse-time errors in CJS. The preload bundle is CJS because sandboxed
 * Electron preload scripts cannot use ESM. Electron and node-pty stay external:
 * Electron provides its own API at runtime, while native addons cannot be inlined.
 */

import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build, type BuildOptions } from "esbuild";

const packageRoot = join(import.meta.dirname, "..");
const repoRoot = join(packageRoot, "../..");
const outDir = join(packageRoot, "out");

// Do not leave renamed or removed modules in the output directory.
await rm(outDir, { force: true, recursive: true });

// The renderer is built by @agentforge/ui; the app serves it from out/client over app://.
// Missing in dev, where the renderer comes from the Vite dev server instead.
await cp(join(repoRoot, "packages/ui/dist"), join(outDir, "client"), { recursive: true }).catch(
  (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") {
      throw error;
    }
  },
);

const shared = {
  bundle: true,
  external: ["electron", "node-pty"],
  logLevel: "warning",
  metafile: true,
  platform: "node",
  sourcemap: "linked",
  target: "node24",
} satisfies BuildOptions;

const builds = await Promise.all([
  build({
    ...shared,
    entryPoints: [join(packageRoot, "src/main.ts")],
    format: "esm",
    outfile: join(outDir, "main.js"),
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
    format: "esm",
    outdir: outDir,
  }),
  build({
    ...shared,
    entryPoints: [join(packageRoot, "src/preload.ts")],
    format: "cjs",
    outfile: join(outDir, "preload.cjs"),
  }),
]);

for (const result of builds) {
  for (const [path, output] of Object.entries(result.metafile.outputs)) {
    const relativePath = path.startsWith(`${repoRoot}/`) ? path.slice(repoRoot.length + 1) : path;
    console.log(`build-desktop: ${relativePath} (${(output.bytes / 1024).toFixed(1)} kB)`);
  }
}
