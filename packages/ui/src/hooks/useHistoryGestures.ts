import { useEffect, useLayoutEffect, useRef } from "react";

import { api } from "../lib/api";
import { createSwipeTracker, scrollsSideways } from "../lib/historySwipe";

const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;

/** The mouse's side buttons and the trackpad's two-finger swipe, as in a browser. */
export function useHistoryGestures(navigate: (direction: "back" | "forward") => void) {
  // Navigating changes `navigate`. The listeners outlive that, or the momentum left in a
  // swipe would count as another one.
  const latest = useRef(navigate);
  useLayoutEffect(() => {
    latest.current = navigate;
  }, [navigate]);
  useEffect(() => {
    const track = createSwipeTracker();
    const onWheel = (event: WheelEvent) => {
      const direction = track(event, (deltaX) => scrollsSideways(event.composedPath(), deltaX));
      if (!direction) return;
      void api.swipe.enabled().then((enabled) => enabled && latest.current(direction));
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== MOUSE_BACK && event.button !== MOUSE_FORWARD) return;
      event.preventDefault();
      latest.current(event.button === MOUSE_BACK ? "back" : "forward");
    };
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);
}
