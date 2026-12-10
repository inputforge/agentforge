import { clsx } from "clsx";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";

/** Gap between the anchor and the layer, and the layer and the viewport edge. */
const GAP = 4;
const MARGIN = 8;

export type PopoverAlign = "start" | "end";

/**
 * Place the layer under its anchor (or over it, when only above has room), aligned to one
 * edge, clamped into the viewport. Writes straight to the element: position follows layout,
 * not React state, so scrolling and resizing never re-render the content.
 */
function place(anchor: HTMLElement, layer: HTMLElement, align: PopoverAlign, matchWidth: boolean) {
  const a = anchor.getBoundingClientRect();
  const viewportW = document.documentElement.clientWidth;
  const viewportH = document.documentElement.clientHeight;
  if (matchWidth) {
    layer.style.minWidth = `${a.width}px`;
  }
  const below = viewportH - a.bottom - GAP - MARGIN;
  const above = a.top - GAP - MARGIN;
  const natural = layer.scrollHeight;
  const flip = natural > below && above > below;
  const room = flip ? above : below;
  layer.style.maxHeight = `${Math.max(0, room)}px`;
  const height = Math.min(natural, room);
  const top = flip ? a.top - GAP - height : a.bottom + GAP;

  const width = layer.offsetWidth;
  const preferred = align === "start" ? a.left : a.right - width;
  const left = Math.min(Math.max(MARGIN, preferred), viewportW - MARGIN - width);
  layer.style.top = `${top}px`;
  layer.style.left = `${left}px`;
}

/**
 * A floating layer anchored to an element. Rendered in a portal so no ancestor clips it and
 * it sits outside the window drag region. Closes on Escape and on a press outside it.
 */
export function Popover({
  anchor,
  open,
  onClose,
  align = "start",
  matchWidth = false,
  className,
  children,
  layerRef,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  align?: PopoverAlign;
  matchWidth?: boolean;
  className?: string;
  children: ReactNode;
  layerRef?: RefObject<HTMLDivElement | null>;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const layer = layerRef ?? ownRef;
  // The latest onClose without re-subscribing listeners on every render.
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  useLayoutEffect(() => {
    const anchorEl = anchor.current;
    const layerEl = layer.current;
    if (!open || !anchorEl || !layerEl) {
      return;
    }
    const update = () => place(anchorEl, layerEl, align, matchWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(layerEl);
    observer.observe(anchorEl);
    window.addEventListener("resize", update);
    // Capture: any scrolling ancestor moves the anchor.
    window.addEventListener("scroll", update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, anchor, layer, align, matchWidth]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // A press in another layer is in a popover nested in this one (a select in a panel).
      const inLayer = target instanceof Element && target.closest("[data-popover-layer]");
      if (!inLayer && !anchor.current?.contains(target)) {
        closeRef.current();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        closeRef.current();
        anchor.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, anchor]);

  if (!open) {
    return null;
  }
  return createPortal(
    <div
      ref={layer}
      data-popover-layer=""
      className={clsx(
        "fixed top-0 left-0 z-50 overflow-y-auto rounded-lg border border-line bg-overlay p-1 shadow-overlay animate-fade-in",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
