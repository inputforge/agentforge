import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { relativeTime } from "./relativeTime";

const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 28) });
});
afterEach(() => {
  vi.useRealTimers();
});

test.each([
  [0, "now"],
  [6 * DAY, "6d"],
  [7 * DAY, "1w"],
  [29 * DAY, "4w"],
  [30 * DAY, "1mo"],
  [364 * DAY, "12mo"],
  [365 * DAY, "1y"],
])("an age of %d ms reads %s", (age, label) => {
  expect(relativeTime(Date.now() - age)).toBe(label);
});
