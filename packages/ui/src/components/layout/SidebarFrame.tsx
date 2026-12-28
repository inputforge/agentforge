import { clsx } from "clsx";
import { useMemo, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import { useSidebarOverlay } from "../../hooks/useSidebarOverlay";
import { SidebarResize, useSidebarWidth } from "./SidebarResize";

export function SidebarFrame({
  label,
  titleBar,
  children,
  expanded,
  overlay,
  onKeyDown,
}: {
  label: string;
  titleBar: ReactNode;
  children: ReactNode;
  expanded: boolean;
  overlay: boolean;
  onKeyDown?: (event: KeyboardEvent) => void;
}) {
  const frame = useRef<HTMLElement>(null);
  useSidebarOverlay(frame, "navigation", overlay && expanded);
  const size = useSidebarWidth(overlay);
  const style = useMemo(
    () => (expanded ? { width: size.width } : undefined),
    [expanded, size.width],
  );
  return (
    <aside
      ref={frame}
      aria-label={label}
      data-overlay={overlay || undefined}
      style={style}
      data-collapsed={!expanded || undefined}
      className={clsx(
        "app-sidebar flex shrink-0 flex-col select-none",
        !expanded
          ? "absolute top-0 left-0 z-10"
          : overlay
            ? "absolute inset-y-0 left-0 z-30"
            : "relative",
      )}
      onKeyDown={onKeyDown}
    >
      <div className="app-titlebar relative z-10 flex h-12 shrink-0 items-center pr-2 [&>button]:size-6">
        {titleBar}
      </div>
      <div
        className={clsx(
          "absolute inset-0 flex-col border-r border-line bg-sidebar pt-12",
          expanded ? "flex" : "hidden",
          overlay && "shadow-overlay motion-safe:animate-reveal",
        )}
      >
        {children}
      </div>
      {expanded && <SidebarResize {...size} />}
    </aside>
  );
}
