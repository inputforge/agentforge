import type { ReactNode } from "react";

/** A content pane's top edge and window drag region. Compose with PaneTitle and PaneActions. */
export function PaneBar({ children }: { children: ReactNode }) {
  return (
    <div className="app-drag flex-shrink-0 h-10 flex items-center gap-2 px-4 border-b border-line bg-canvas min-w-0">
      {children}
    </div>
  );
}

export function PaneTitle({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2 min-w-0 flex-1">{children}</div>;
}

/** The name of what fills the pane: a thread, a project, a document. */
export function PaneHeading({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span className="truncate text-lg font-semibold text-fg-strong" title={title}>
      {children}
    </span>
  );
}

export function PaneActions({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2 flex-shrink-0">{children}</div>;
}
