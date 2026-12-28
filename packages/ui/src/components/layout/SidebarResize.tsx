import { useCallback, useEffect, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { create } from "zustand";

const KEY = "agentforge.sidebar.width";
const DEFAULT = 256;
const MAX = 432;

function limit(windowWidth: number, overlay: boolean) {
  // Leave a click target beside an overlay, or room for chat and a split when pinned.
  const remaining = windowWidth - (overlay ? 64 : 640);
  return Math.max(DEFAULT, Math.min(MAX, Math.floor(remaining / 4) * 4));
}

function savedWidth() {
  try {
    const value = Number(localStorage.getItem(KEY));
    if (Number.isFinite(value) && value >= DEFAULT && value <= MAX) return value;
  } catch {
    // Use the default in a profile without writable preferences.
  }
  return DEFAULT;
}

const usePreferredWidth = create<{ preferred: number }>(() => ({ preferred: savedWidth() }));
const setPreferred = (preferred: number) => usePreferredWidth.setState({ preferred });

export function useSidebarWidth(overlay: boolean) {
  const preferred = usePreferredWidth((s) => s.preferred);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const max = limit(windowWidth, overlay);
  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(KEY, String(preferred));
      } catch {
        // Resizing still works.
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [preferred]);
  return { width: Math.min(max, preferred), max, resize: setPreferred };
}

function startDrag(event: PointerEvent<HTMLDivElement>) {
  if (event.button !== 0) return;
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
}

export function SidebarResize({ width, max, resize }: ReturnType<typeof useSidebarWidth>) {
  const set = useCallback(
    (value: number) => {
      resize(Math.min(max, Math.max(DEFAULT, Math.round(value / 4) * 4)));
    },
    [max, resize],
  );
  const reset = useCallback(() => resize(DEFAULT), [resize]);
  const keyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") set(width - 16);
      else if (event.key === "ArrowRight") set(width + 16);
      else if (event.key === "Home") set(DEFAULT);
      else if (event.key === "End") set(max);
      else return;
      event.preventDefault();
    },
    [max, width, set],
  );
  const drag = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) set(event.clientX);
    },
    [set],
  );
  return (
    <div
      role="separator"
      aria-label="Sidebar width"
      aria-orientation="vertical"
      aria-valuemin={DEFAULT}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize the sidebar. Double-click to reset."
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none hover:bg-fg/10 focus-visible:bg-accent/40"
      onPointerDown={startDrag}
      onPointerMove={drag}
      onDoubleClick={reset}
      onKeyDown={keyDown}
    />
  );
}
