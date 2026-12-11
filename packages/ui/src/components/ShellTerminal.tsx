import { X, Terminal, FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";

import { useForgeTerminal } from "../hooks/useForgeTerminal";
import { api } from "../lib/api";
import { IconButton } from "./layout/IconButton";

interface ShellTerminalProps {
  /** The project whose repo root the shell opens in. */
  projectId: string;
  onClose: () => void;
}

export function ShellTerminal({ projectId, onClose }: ShellTerminalProps) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [cwd, setCwd] = useState("");
  const { containerRef } = useForgeTerminal(sessionId);

  useEffect(() => {
    let cancelled = false;
    let createdId: string | null = null;

    api.shell
      .create(projectId)
      .then(({ id, cwd: dir }) => {
        if (cancelled) {
          api.shell.kill(id).catch(() => {
            /* empty */
          });
          return;
        }
        createdId = id;
        setCwd(dir);
        setSessionId(id);
      })
      .catch(console.error);

    return () => {
      cancelled = true;
      if (createdId) {
        api.shell.kill(createdId).catch(() => {
          /* empty */
        });
      }
    };
  }, [projectId]);

  const displayCwd = cwd
    ? cwd.replace(/^.*?\/([^/]+\/[^/]+)\/?$/, "$1").replace(/^.*\/([^/]+)\/?$/, "$1") || cwd
    : "";

  return (
    <div className="fixed bottom-0 left-0 right-0 h-[42vh] min-h-50 bg-sidebar border-t border-line z-50 flex flex-col animate-slide-in-bottom shadow-overlay">
      <div className="flex items-center justify-between px-4 h-8 flex-shrink-0 bg-sidebar border-b border-line select-none">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal size={16} className="text-fg-muted flex-shrink-0" />
          <span className="text-sm font-medium text-fg flex-shrink-0">Shell</span>
          {displayCwd && (
            <>
              <span className="text-fg-faint text-sm">·</span>
              <div className="flex items-center gap-1 min-w-0">
                <FolderOpen size={16} className="text-fg-muted flex-shrink-0" />
                <span className="text-fg-muted text-xs font-mono truncate" title={cwd}>
                  {displayCwd}
                </span>
              </div>
            </>
          )}
        </div>
        <IconButton icon={X} label="Close terminal" onClick={onClose} />
      </div>
      <div className="flex-1 overflow-hidden bg-sidebar p-1">
        <div ref={containerRef} className="w-full h-full" />
      </div>
    </div>
  );
}
