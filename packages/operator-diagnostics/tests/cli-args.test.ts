import { describe, expect, test } from "bun:test";

import { parseIntegerValue, parseKeyValueArgs, parseKeyValueArgsWithRest } from "../src/cli-args";
import { requireValue } from "@datacore/workspace-tooling/cli-args";

describe("cli-args", () => {
  test("parses key/value flags", () => {
    expect(parseKeyValueArgs(["--config", "dev", "--mode", "apply"])).toEqual({
      "--config": "dev",
      "--mode": "apply",
    });
  });

  test("captures positional arguments after --", () => {
    expect(parseKeyValueArgsWithRest(["--project", "datacore", "--", "audit", "--json"])).toEqual({
      values: { "--project": "datacore" },
      rest: ["audit", "--json"],
    });
  });

  test("throws when a flag is missing its value", () => {
    expect(() => requireValue(["--project"], 0)).toThrow("--project requires a value");
  });

  test("throws on positional arguments before the rest delimiter", () => {
    expect(() => parseKeyValueArgsWithRest(["audit"])).toThrow("Unexpected argument: audit");
  });

  test("rejects the rest delimiter when positional arguments are not allowed", () => {
    expect(() => parseKeyValueArgs(["--"])).toThrow("Unexpected argument: --");
  });

  test("parses integer values and rejects partial or fractional input", () => {
    expect(parseIntegerValue("  +12 ")).toBe(12);
    expect(parseIntegerValue("-3")).toBe(-3);
    expect(parseIntegerValue("1e2")).toBe(100);
    for (const value of [undefined, "", "  ", "1.5", "12ms"]) {
      expect(parseIntegerValue(value)).toBeUndefined();
    }
  });

});
