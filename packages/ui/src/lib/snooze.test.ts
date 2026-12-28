import { expect, test } from "vitest";

import { snoozeOptions } from "./snooze";

test("offers the next morning and the next Monday at nine", () => {
  const sunday = new Date(2026, 11, 27, 15).getTime();
  const monday = new Date(2026, 11, 28, 8).getTime();
  const nextMonday = new Date(2027, 0, 4, 9).getTime();

  expect(snoozeOptions(sunday)[3]?.until).toBe(new Date(2026, 11, 28, 9).getTime());
  expect(snoozeOptions(monday)[2]?.until).toBe(new Date(2026, 11, 29, 9).getTime());
  expect(snoozeOptions(monday)[3]?.until).toBe(nextMonday);
});
