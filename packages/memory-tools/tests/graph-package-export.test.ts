import { describe, expect, test } from "bun:test";

import {
  createRuntimeGraphWriter,
  writeGraphEventDraftsToRuntime,
} from "../src/index.ts";

describe("memory-tools graph package exports", () => {
  test("re-exports graph writeback helpers from the package root", () => {
    expect(typeof createRuntimeGraphWriter).toBe("function");
    expect(typeof writeGraphEventDraftsToRuntime).toBe("function");
  });
});
