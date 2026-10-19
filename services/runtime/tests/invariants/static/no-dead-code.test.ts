/**
 * Invariant: no dead exports, no unreachable files.
 *
 * The audit command owns the scan heuristics; this invariant independently
 * asserts the shared result so CI and the operator report cannot drift.
 */

import { describe, expect, test } from "bun:test";

import { scanDeadCode } from "../../../scripts/audit/dead-code.js";

describe("invariant: no dead code under src/, tests/, scripts/", () => {
  const { unusedExports, unusedFiles } = scanDeadCode();

  test("every export is referenced somewhere else in the repo", () => {
    expect(unusedExports).toEqual([]);
  });

  test("every src/ file is reachable through some import chain", () => {
    expect(unusedFiles).toEqual([]);
  });
});
