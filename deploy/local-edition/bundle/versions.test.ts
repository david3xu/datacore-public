import { describe, expect, test } from "bun:test";

import { assertVersionsConsistent, readPackageVersion, shellVersionLine } from "./versions";

describe("assertVersionsConsistent", () => {
  test("passes when all three versions match", () => {
    expect(() => assertVersionsConsistent({ runtime: "0.1.37", coordinator: "0.1.37", gateway: "0.1.37" })).not.toThrow();
  });

  test("throws when runtime differs from coordinator", () => {
    expect(() => assertVersionsConsistent({ runtime: "0.1.37", coordinator: "0.0.0", gateway: "0.1.37" })).toThrow(/disagree/);
  });

  test("throws when runtime differs from gateway", () => {
    expect(() => assertVersionsConsistent({ runtime: "0.1.37", coordinator: "0.1.37", gateway: "0.0.0" })).toThrow(/disagree/);
  });

  test("throws when coordinator differs from gateway (even if both differ from runtime)", () => {
    expect(() => assertVersionsConsistent({ runtime: "0.1.37", coordinator: "0.1.36", gateway: "0.0.0" })).toThrow(/disagree/);
  });

  test("error message names each disagreeing component (Bug #13 reproduction)", () => {
    // Pin the regression: the original 2026-06-07 live install showed
    // runtime=0.1.37 + coordinator=0.0.0 + gateway=0.0.0. Verify the
    // error message identifies all three so the next operator who
    // forgets to bump knows which package.json to edit.
    try {
      assertVersionsConsistent({ runtime: "0.1.37", coordinator: "0.0.0", gateway: "0.0.0" });
      throw new Error("expected assertVersionsConsistent to throw");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("runtime");
      expect(message).toContain("coordinator");
      expect(message).toContain("gateway");
      expect(message).toContain("0.1.37");
      expect(message).toContain("0.0.0");
    }
  });
});

describe("readPackageVersion", () => {
  test("returns the version string for a real package.json", () => {
    // Use this repo's own services/runtime/package.json. As long as
    // someone bumps it, this assertion will keep passing — we only
    // care that the function returns a non-empty string.
    const version = readPackageVersion("services/runtime/package.json");
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe("shellVersionLine", () => {
  test("joins versions with single spaces in runtime/coord/gateway order", () => {
    expect(shellVersionLine({ runtime: "0.1.37", coordinator: "0.1.37", gateway: "0.1.37" })).toBe("0.1.37 0.1.37 0.1.37");
  });
});
