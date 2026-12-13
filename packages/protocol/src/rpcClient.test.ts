import { describe, expect, it } from "vitest";

import { trimOmitted } from "./rpcClient.ts";

describe("trimOmitted", () => {
  it("drops trailing undefined so omitted optionals stay absent after JSON", () => {
    expect(JSON.stringify(trimOmitted(["/home", undefined, undefined]))).toBe('["/home"]');
    expect(trimOmitted([undefined])).toEqual([]);
  });

  it("keeps a deliberate null and an undefined before a present argument", () => {
    expect(trimOmitted([null])).toEqual([null]);
    expect(trimOmitted(["id", undefined, { x: 1 }])).toEqual(["id", undefined, { x: 1 }]);
  });
});
