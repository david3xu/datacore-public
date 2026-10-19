import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import type { DoctorReport } from "./doctor";
import { SKIP_GATE_ENV_VAR, SKIP_GATE_VALUE, runDoctorGate } from "./doctor-gate";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

function tempBundle(): string {
  const dir = mkdtempSync(join(tmpdir(), "doctor-gate-test-"));
  tempDirs.push(dir);
  return dir;
}

/**
 * Build a stub doctor result with the requested counts. The test
 * cases never read the .results array in detail; they only check
 * how the gate routes on fail count and how it formats the error.
 */
function stubReport(ok: number, fail: number, skip: number = 0): DoctorReport {
  const results = [];
  for (let i = 0; i < ok; i++) results.push({ name: `check-ok-${i}`, status: "ok" as const });
  for (let i = 0; i < fail; i++) results.push({ name: `check-fail-${i}`, status: "fail" as const, detail: "stub failure" });
  for (let i = 0; i < skip; i++) results.push({ name: `check-skip-${i}`, status: "skip" as const });
  return { results, ok, fail, skip };
}

describe("doctor gate", () => {
  test("passes silently when doctor reports zero failures", async () => {
    const bundleDir = tempBundle();
    mkdirSync(bundleDir, { recursive: true });
    const written: string[] = [];
    const warns: string[] = [];

    await runDoctorGate(bundleDir, {
      env: {},
      doctorRunner: async () => stubReport(11, 0, 1),
      writeOut: (text) => { written.push(text); },
      warn: (msg) => { warns.push(msg); },
    });

    // The formatted report is still written to stdout so operators
    // see the green doctor output in their install transcript.
    expect(written.length).toBeGreaterThan(0);
    expect(written.join("")).toContain("11 ok");
    // No warning when the gate runs normally.
    expect(warns.length).toBe(0);
  });

  test("throws when doctor reports any failures", async () => {
    const bundleDir = tempBundle();
    mkdirSync(bundleDir, { recursive: true });

    await expect(
      runDoctorGate(bundleDir, {
        env: {},
        doctorRunner: async () => stubReport(8, 3),
        writeOut: () => {},
        warn: () => {},
      }),
    ).rejects.toThrow(/Doctor gate failed: 3 check\(s\) reported failures/);
  });

  test("error message names the bypass env var so operators can find the escape hatch", async () => {
    const bundleDir = tempBundle();
    mkdirSync(bundleDir, { recursive: true });

    try {
      await runDoctorGate(bundleDir, {
        env: {},
        doctorRunner: async () => stubReport(0, 1),
        writeOut: () => {},
        warn: () => {},
      });
      throw new Error("expected gate to throw");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain(SKIP_GATE_ENV_VAR);
      expect(message).toContain(SKIP_GATE_VALUE);
      // The message points operators at the report above, not at a
      // fresh remediation runbook, so doctor remains the single
      // source of remediation truth.
      expect(message).toContain("Inspect the failures above");
    }
  });

  test(`bypass env var (${SKIP_GATE_ENV_VAR}=${SKIP_GATE_VALUE}) skips doctor entirely`, async () => {
    const bundleDir = tempBundle();
    mkdirSync(bundleDir, { recursive: true });
    const warns: string[] = [];
    let doctorCalled = false;

    await runDoctorGate(bundleDir, {
      env: { [SKIP_GATE_ENV_VAR]: SKIP_GATE_VALUE },
      doctorRunner: async () => {
        doctorCalled = true;
        return stubReport(0, 99);  // Even with 99 failures, bypass wins.
      },
      writeOut: () => {},
      warn: (msg) => { warns.push(msg); },
    });

    // Doctor must not be invoked at all when bypass is active.
    expect(doctorCalled).toBe(false);
    // Warning is logged so the bypass is visible in transcripts.
    expect(warns.length).toBe(1);
    expect(warns[0]).toContain(SKIP_GATE_ENV_VAR);
    expect(warns[0]).toContain(SKIP_GATE_VALUE);
  });

  test("bypass requires the exact value '1' — other truthy values do NOT bypass", async () => {
    const bundleDir = tempBundle();
    mkdirSync(bundleDir, { recursive: true });

    // Each of these should run the gate normally (NOT bypass), so a
    // failing doctor still throws. This pins down the contract: the
    // bypass is opt-in via a specific token, not via any truthy value.
    for (const value of ["true", "yes", "TRUE", "0", "", "  "]) {
      await expect(
        runDoctorGate(bundleDir, {
          env: { [SKIP_GATE_ENV_VAR]: value },
          doctorRunner: async () => stubReport(0, 1),
          writeOut: () => {},
          warn: () => {},
        }),
      ).rejects.toThrow(/Doctor gate failed/);
    }
  });
});
