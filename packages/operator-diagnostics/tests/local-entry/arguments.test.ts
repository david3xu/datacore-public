import { describe, expect, test } from "bun:test";

import { integerArg } from "../../src/local-entry/arguments";

describe("local-entry argument values", () => {
  test("accepts signed integers and rejects partial integer values", () => {
    expect(integerArg("  -42 ")).toBe(-42);
    expect(integerArg("0")).toBe(0);
    for (const value of [undefined, "1.5", "12ms"]) {
      expect(() => integerArg(value)).toThrow("Expected integer");
    }
  });
});
