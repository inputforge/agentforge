import { isAbsolute, resolve } from "node:path";

import { isExecutableFile, whichSync } from "../lib/which.ts";

export function resolveAntigravityPath(): string | null {
  const configured = process.env.ANTIGRAVITY_PATH;
  if (configured) {
    return isAbsolute(configured) && isExecutableFile(configured) ? configured : null;
  }
  const executable = whichSync("agy");
  return executable ? resolve(executable) : null;
}
