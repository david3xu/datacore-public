import { describe, expect, test } from "bun:test";
import {
  readContextString,
  readOptionalString,
  readOptionalStringArray,
} from "../src/value-readers.ts";

describe("value-readers", () => {
  test("readOptionalString trims and rejects empty", () => {
    expect(readOptionalString("  hello  ")).toBe("hello");
    expect(readOptionalString("   ")).toBeUndefined();
    expect(readOptionalString(1)).toBeUndefined();
  });

  test("readOptionalStringArray filters invalid entries", () => {
    expect(readOptionalStringArray([" a ", "", 2, "b"])).toEqual(["a", "b"]);
    expect(readOptionalStringArray(null)).toEqual([]);
  });

  test("readContextString reads keyed context fields", () => {
    expect(readContextString({ task_id: " DC-1 " }, "task_id")).toBe("DC-1");
    expect(readContextString({}, "task_id")).toBeUndefined();
  });
});
