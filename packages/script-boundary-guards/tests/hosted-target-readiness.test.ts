import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

import { checkHostedTargetReadiness } from "../src/hosted-target-readiness/index.ts";
import {
  HOSTED_CAPABILITY_DEBT,
  HOSTED_CAPABLE_PROOFS,
  HOSTED_REQUIRED_PROOFS,
  LOCAL_ONLY_PROOFS,
} from "../src/hosted-target-readiness/policy.ts";

// Oracles anchored here. The repo root is three levels up from this test file.
const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const WRAPPER_SCRIPT_RELATIVE_PATH = "scripts/check-hosted-target-readiness.sh";
const WRAPPER_OK_MESSAGE = "Hosted-target readiness: ok";
const EXPECTED_DEBT_CEILING = 4;

describe("G2 hosted-target readiness", () => {
  const result = checkHostedTargetReadiness(REPO_ROOT, LOCAL_LOOPBACK_HOST);

  test("every proof directory is classified", () => {
    // A failure here means a new proof was added without declaring whether it can
    // address a hosted target. Local-only is the safe default.
    expect(result.unclassified).toEqual([]);
  });

  test("no hosted-capable proof binds the local host", () => {
    // This is the failure mode G1 cannot see. A file that imports the canonical
    // constant holds no literal and still resolves locally on every run.
    expect(result.localBindings).toEqual([]);
  });

  test("every hosted-phase gate is capable or carries a debt entry", () => {
    expect(result.undeclaredDebt).toEqual([]);
  });

  test("no debt entry is stale", () => {
    // A proof that became hosted-capable must lose its entry, which is what makes
    // the debt list shrink rather than rot.
    expect(result.staleDebt).toEqual([]);
  });

  test("the two classifications are disjoint", () => {
    const overlap = HOSTED_CAPABLE_PROOFS.filter((proof) => LOCAL_ONLY_PROOFS.includes(proof));
    expect(overlap).toEqual([]);
  });

  test("every debt entry names a hosted-required proof and a blocking site", () => {
    for (const entry of HOSTED_CAPABILITY_DEBT) {
      expect(HOSTED_REQUIRED_PROOFS).toContain(entry.proof);
      expect(entry.blockingSite.length).toBeGreaterThan(0);
      expect(entry.reason.length).toBeGreaterThan(0);
    }
  });

  test("the debt list only shrinks", () => {
    // Pins the direction of travel. Raising this number requires deleting the
    // assertion, which is a visible act in review rather than a silent drift.
    expect(HOSTED_CAPABILITY_DEBT.length).toBeLessThanOrEqual(EXPECTED_DEBT_CEILING);
  });

  test("a hosted-capable proof that binds the local host is reported", () => {
    // Real negative case. The committed policy is green by construction, so the
    // detector is exercised against a deliberately wrong classification: declaring
    // front-door hosted-capable must surface the site that pins the host.
    const wrong = checkHostedTargetReadiness(REPO_ROOT, LOCAL_LOOPBACK_HOST, {
      debt: [],
      helperDirs: ["shared"],
      hostedCapableProofs: ["front-door"],
      hostedRequiredProofs: [],
      localOnlyProofs: LOCAL_ONLY_PROOFS.filter((proof) => proof !== "front-door"),
    });
    expect(wrong.localBindings).toContain("proofs/front-door/run.sh");
  });

  test("an unclassified proof directory is reported", () => {
    // Proves the surface-parity direction fires rather than silently passing.
    const wrong = checkHostedTargetReadiness(REPO_ROOT, LOCAL_LOOPBACK_HOST, {
      debt: [],
      helperDirs: [],
      hostedCapableProofs: [],
      hostedRequiredProofs: [],
      localOnlyProofs: [],
    });
    expect(wrong.unclassified).toContain("full-platform");
    expect(wrong.unclassified).toContain("live-database-read-surface");
  });

  test("a hosted gate with no capability and no debt entry is reported", () => {
    const wrong = checkHostedTargetReadiness(REPO_ROOT, LOCAL_LOOPBACK_HOST, {
      debt: [],
      helperDirs: ["shared"],
      hostedCapableProofs: [],
      hostedRequiredProofs: ["full-platform"],
      localOnlyProofs: LOCAL_ONLY_PROOFS,
    });
    expect(wrong.undeclaredDebt).toContain("full-platform");
  });

  test("a stale debt entry is reported", () => {
    const wrong = checkHostedTargetReadiness(REPO_ROOT, LOCAL_LOOPBACK_HOST, {
      debt: [{ proof: "append-latency" }],
      helperDirs: ["shared"],
      hostedCapableProofs: ["append-latency"],
      hostedRequiredProofs: [],
      localOnlyProofs: LOCAL_ONLY_PROOFS,
    });
    expect(wrong.staleDebt).toContain("append-latency");
  });

  test("the root wrapper runs the gate and reports ok", () => {
    const run = spawnSync("bash", [join(REPO_ROOT, WRAPPER_SCRIPT_RELATIVE_PATH)], {
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(WRAPPER_OK_MESSAGE);
  });
});
