import type { ITerminalOptions } from "@xterm/xterm";

/** The theme is not here: it follows the app's theme (theme/themes.ts `terminalThemeFor`). */
export const TERMINAL_OPTIONS: ITerminalOptions = {
  cursorBlink: true,
  fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace',
  fontSize: 12,
  scrollback: 5000,
};
