import { expect, test } from "vitest";

import { createSwipeTracker } from "./historySwipe";

function swipe(
  steps: [number, number][],
  { startsAt = 0, scrolls = false, shiftKey = false } = {},
) {
  const track = createSwipeTracker();
  return steps
    .map(([deltaX, deltaY], i) =>
      track(
        { deltaX, deltaY, shiftKey, ctrlKey: false, timeStamp: startsAt + i * 16 },
        () => scrolls,
      ),
    )
    .filter(Boolean);
}
const steady = (x: number, y: number, count = 20) =>
  Array.from({ length: count }, (): [number, number] => [x, y]);

test("one swipe navigates once, whatever its momentum", () => {
  expect(swipe(steady(-20, 1, 60))).toEqual(["back"]);
  expect(swipe(steady(20, 1, 60))).toEqual(["forward"]);
});

test("scrolling is not a swipe", () => {
  expect(swipe(steady(-3, 20, 60))).toEqual([]);
  expect(swipe(steady(-10, 0, 5))).toEqual([]);
  expect(swipe(steady(-20, 0), { scrolls: true })).toEqual([]);
  expect(swipe(steady(-20, 0), { shiftKey: true })).toEqual([]);
});

test("a pause starts a new gesture", () => {
  const track = createSwipeTracker();
  const go = (timeStamp: number) =>
    track({ deltaX: -130, deltaY: 0, shiftKey: false, ctrlKey: false, timeStamp }, () => false);
  expect([go(0), go(16), go(400)]).toEqual(["back", undefined, "back"]);
});
