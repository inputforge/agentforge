/**
 * Bundle Electron's main and preload, and the local server that main starts.
 *
 * Bundling is mandatory: the packages are TypeScript sources, and the shipped Electron
 * runtime executes JavaScript.
 *
 * Main is ESM; the preload bundle is CJS because sandboxed Electron preload scripts cannot
 * use ESM. Electron and node-pty stay external: Electron provides its own API at runtime,
 * while native addons cannot be inlined.
 */

import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build, type BuildOptions } from "esbuild";

import { buildServer, REQUIRE_SHIM } from "../../server/scripts/bundle.ts";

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
    banner: { js: REQUIRE_SHIM },
    entryPoints: [join(packageRoot, "src/main.ts")],
    format: "esm",
    outfile: join(outDir, "main.js"),
  }),
  build({
    ...shared,
    entryPoints: [join(packageRoot, "src/preload.ts")],
    format: "cjs",
    outfile: join(outDir, "preload.cjs"),
  }),
]);

// The local server runs as a child of main, from server.js beside main.js.
await buildServer(outDir);

for (const result of builds) {
  for (const [path, output] of Object.entries(result.metafile.outputs)) {
    const relativePath = path.startsWith(`${repoRoot}/`) ? path.slice(repoRoot.length + 1) : path;
    console.log(`build-desktop: ${relativePath} (${(output.bytes / 1024).toFixed(1)} kB)`);
  }
}
