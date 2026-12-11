import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import type { ITerminalInitOnlyOptions, ITerminalOptions, ITheme } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";

/** `theme` follows changes; the other options are read once, at creation. */
export function useXTerm(options?: ITerminalOptions & ITerminalInitOnlyOptions, theme?: ITheme) {
  const ref = useRef<HTMLDivElement>(null);
  const optionsRef = useRef(options);
  const themeRef = useRef(theme);
  const terminalRef = useRef<Terminal | null>(null);
  const [instance, setInstance] = useState<Terminal | null>(null);

  useEffect(() => {
    const terminal = new Terminal({ ...optionsRef.current, theme: themeRef.current });
    terminalRef.current = terminal;
    if (ref.current) {
      terminal.open(ref.current);
      terminal.focus();
    }
    setInstance(terminal);
    return () => {
      terminal.dispose();
      terminalRef.current = null;
      setInstance(null);
    };
  }, []);

  useEffect(() => {
    themeRef.current = theme;
    if (terminalRef.current && theme) {
      terminalRef.current.options.theme = theme;
    }
  }, [theme]);

  return { instance, ref };
}
