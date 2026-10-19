import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { checkEndpointLiterals } from "../src/endpoint-literals/index.ts";
import {
  LOOPBACK_EXEMPT_FILES,
  LOOPBACK_LITERAL_BASELINE,
} from "../src/endpoint-literals/baseline.ts";

// Oracles anchored here. The repo root is four levels up from this test file.
const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const EXPECTED_BASELINE_SIZE = 10;
const WRAPPER_SCRIPT_RELATIVE_PATH = "scripts/check-endpoint-literals.sh";
const WRAPPER_OK_MESSAGE = "Endpoint-literal ratchet: ok";

describe("G1 endpoint-literal ratchet", () => {
  const result = checkEndpointLiterals(REPO_ROOT);

  test("no new loopback literals outside the baseline", () => {
    // A failure here means a source file gained a hardcoded loopback host.
    // The fix is to import LOCAL_LOOPBACK_HOST from
    // @datacore/workspace-tooling/loopback, not to extend the baseline.
    expect(result.newLeaks).toEqual([]);
  });

  test("baseline contains no stale entries", () => {
    // A failure here means a listed file was cleaned but its entry remains.
    // Remove the entry. This is what makes the baseline shrink rather than rot.
    expect(result.staleEntries).toEqual([]);
  });

  test("exempt files are never reported", () => {
    for (const exempt of LOOPBACK_EXEMPT_FILES) {
      expect(result.observed).not.toContain(exempt);
    }
  });

  test("the ratchet only tightens", () => {
    // Pins the direction of travel. Raising this number requires deleting the
    // assertion, which is a visible act in review rather than a silent drift.
    expect(LOOPBACK_LITERAL_BASELINE.length).toBeLessThanOrEqual(
      EXPECTED_BASELINE_SIZE,
    );
  });

  test("excludes test files by rule rather than by baseline entry", () => {
    // Tests bind loopback because that is their job. If they were scanned, the
    // baseline would be roughly 105 files instead of 22 and the signal would be
    // buried.
    expect(result.observed.some((rel) => rel.endsWith(".test.ts"))).toBe(false);
    expect(result.observed.some((rel) => rel.includes("/tests/"))).toBe(false);
  });

  test("the root wrapper runs the ratchet and reports ok", () => {
    // Runs the gate the way product-health invokes it. A wrapper that resolves
    // the wrong module path, or a facade that loses its main export, fails here
    // rather than at gate time on someone else's run.
    const run = spawnSync("bash", [join(REPO_ROOT, WRAPPER_SCRIPT_RELATIVE_PATH)], {
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(WRAPPER_OK_MESSAGE);
  });
});
