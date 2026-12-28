const SWIPE_DISTANCE = 120;
/** A swipe, its momentum included, is one run of wheel events with no longer gap than this. */
const GESTURE_GAP_MS = 150;

type Direction = "back" | "forward";
type Wheel = Pick<WheelEvent, "deltaX" | "deltaY" | "shiftKey" | "ctrlKey" | "timeStamp">;

/** Recognises a two-finger horizontal swipe, at most once a gesture. A gesture that starts
 * where the content itself can scroll sideways belongs to that content until it ends. */
export function createSwipeTracker() {
  let last = -Infinity;
  let x = 0;
  let y = 0;
  let spent = false;
  return (event: Wheel, scrollsSideways: (deltaX: number) => boolean): Direction | undefined => {
    if (event.timeStamp - last > GESTURE_GAP_MS) {
      x = 0;
      y = 0;
      spent = false;
    }
    last = event.timeStamp;
    if (spent || event.deltaX === 0) {
      y += Math.abs(event.deltaY);
      return undefined;
    }
    if (event.shiftKey || event.ctrlKey || (x === 0 && scrollsSideways(event.deltaX))) {
      spent = true;
      return undefined;
    }
    x += event.deltaX;
    y += Math.abs(event.deltaY);
    if (Math.abs(x) < SWIPE_DISTANCE || Math.abs(x) < y * 2) return undefined;
    spent = true;
    return x < 0 ? "back" : "forward";
  };
}

export function scrollsSideways(path: EventTarget[], deltaX: number): boolean {
  return path.some((node) => {
    if (!(node instanceof HTMLElement) || node.scrollWidth <= node.clientWidth) return false;
    if (!["auto", "scroll"].includes(getComputedStyle(node).overflowX)) return false;
    return deltaX < 0
      ? node.scrollLeft > 0
      : Math.ceil(node.scrollLeft + node.clientWidth) < node.scrollWidth;
  });
}
