import { describe, expect, it } from "vitest";

import { TurnWaits } from "./turnWaits.ts";

describe("TurnWaits", () => {
  it("allows a wait nobody is waiting back on", () => {
    const waits = new TurnWaits();
    waits.add("a", ["b"]);

    expect(waits.cycle("c", ["a", "b"])).toBeNull();
  });

  it("refuses a direct mutual wait", () => {
    const waits = new TurnWaits();
    waits.add("a", ["b"]);

    expect(waits.cycle("b", ["a"])).toEqual(["a", "b"]);
  });

  it("refuses a wait that closes a longer cycle", () => {
    const waits = new TurnWaits();
    waits.add("a", ["b"]);
    waits.add("b", ["c"]);

    expect(waits.cycle("c", ["a"])).toEqual(["a", "b", "c"]);
  });

  it("forgets a wait once released", () => {
    const waits = new TurnWaits();
    const release = waits.add("a", ["b"]);
    release();

    expect(waits.cycle("b", ["a"])).toBeNull();
    expect(waits.waitingOn("a")).toEqual([]);
  });

  it("keeps a newer wait when an older one is released late", () => {
    const waits = new TurnWaits();
    const releaseOld = waits.add("a", ["b"]);
    waits.add("a", ["c"]);
    releaseOld();

    expect(waits.waitingOn("a")).toEqual(["c"]);
  });
});
