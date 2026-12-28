import { clsx } from "clsx";
import { useCallback } from "react";
import type { PointerEvent } from "react";

/**
 * A hairline divider between two splits. Dragging reports the docked side's share of the
 * parent element, measured from the edge the dock sits on (right or bottom).
 */
export function SplitHandle({
  axis,
  onResize,
}: {
  /** `x` divides side by side (a vsplit); `y` stacks (an hsplit). */
  axis: "x" | "y";
  onResize: (share: number) => void;
}) {
  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const parent = event.currentTarget.closest("[data-split-container]");
      if (!parent) {
        return;
      }
      event.preventDefault();
      const handle = event.currentTarget;
      handle.setPointerCapture(event.pointerId);
      const rect = parent.getBoundingClientRect();
      const move = (e: globalThis.PointerEvent) =>
        onResize(
          axis === "x"
            ? (rect.right - e.clientX) / rect.width
            : (rect.bottom - e.clientY) / rect.height,
        );
      const stop = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", stop);
        handle.removeEventListener("pointercancel", stop);
        document.body.style.cursor = "";
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", stop);
      handle.addEventListener("pointercancel", stop);
      // Keep the resize cursor while the pointer outruns the handle.
      document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
    },
    [axis, onResize],
  );

  return (
    <div className={clsx("relative z-10 flex-shrink-0 bg-line", axis === "x" ? "w-px" : "h-px")}>
      <div
        role="separator"
        aria-orientation={axis === "x" ? "vertical" : "horizontal"}
        className={clsx(
          "absolute transition-colors hover:bg-accent/60 active:bg-accent",
          axis === "x"
            ? "inset-y-0 -left-1 w-2 cursor-col-resize"
            : "inset-x-0 -top-1 h-2 cursor-row-resize",
        )}
        onPointerDown={handlePointerDown}
      />
    </div>
  );
}
