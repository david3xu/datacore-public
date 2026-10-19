import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPlanningLedgerLifecycleRunOptions, main, runPlanningLedgerLifecycleProof } from "./proof";
import { createPlanningLedgerLifecycleProofSummary } from "./summary";

describe("planning ledger lifecycle proof summary", () => {
  test("keeps planning-ledger-lifecycle proof export surface explicit and stable", async () => {
    const mod = await import("./proof.ts");
    expect(Object.keys(mod).sort()).toEqual([
      "createPlanningLedgerLifecycleProofSummary",
      "createPlanningLedgerLifecycleRunOptions",
      "main",
      "parseSummaryArgs",
      "runPlanningLedgerLifecycleProof",
      "writePlanningLedgerLifecycleSummary",
    ]);
  });

  test("captures the ledger proof chain and non-authority guarantees", () => {
    const summary = createPlanningLedgerLifecycleProofSummary();

    expect(summary.status).toBe("ok");
    expect(summary.verified_steps).toContain(
      "ledger-only decision links cannot satisfy implementation decision-readiness",
    );
    expect(summary.verified_steps).toContain(
      "ledger-only evidence and lesson links cannot satisfy close gates",
    );
    expect(summary.non_authority_guarantees).toContain(
      "ledger links do not claim, lease, dispatch, or route work",
    );
    expect(summary.evidence.lifecycle_tests).toBe(
      "services/runtime/tests/platform/tasks-lifecycle.test.ts",
    );
  });

  test("writes a summary artifact", () => {
    const root = join(tmpdir(), `datacore-ledger-proof-${crypto.randomUUID()}`);
    const summaryPath = join(root, "summary.json");
    mkdirSync(root, { recursive: true });
    try {
      expect(main(["summarize", "--summary", summaryPath])).toBe(0);
      const summary = JSON.parse(readFileSync(summaryPath, "utf8")) as { proof?: string };
      expect(summary.proof).toBe("planning-ledger-lifecycle");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("builds run options from platform root and proof artifact env", () => {
    const root = join(tmpdir(), `datacore-ledger-proof-root-${crypto.randomUUID()}`);
    const artifactDir = join(root, "custom-artifacts");
    expect(createPlanningLedgerLifecycleRunOptions({
      DATACORE_PLATFORM_ROOT: root,
      DATACORE_PLANNING_LEDGER_PROOF_ARTIFACT_DIR: artifactDir,
    })).toEqual({ rootDir: root, artifactDir });
  });

  test("runs lifecycle tests before writing summary", () => {
    const root = join(tmpdir(), `datacore-ledger-proof-run-${crypto.randomUUID()}`);
    const artifactDir = join(root, "artifacts");
    const calls: string[] = [];
    mkdirSync(root, { recursive: true });
    try {
      const exit = runPlanningLedgerLifecycleProof(
        { rootDir: root, artifactDir },
        {
          runCommand: (cmd, options) => {
            calls.push(`${options?.cwd}:${cmd.join(" ")}`);
            return { exitCode: 0 };
          },
          stdout: (message) => {
            calls.push(`stdout:${message}`);
          },
        },
      );

      expect(exit).toBe(0);
      expect(calls).toContain(`stdout:proof: Runtime planning-ledger lifecycle projection tests`);
      expect(calls).toContain(`${join(root, "services", "runtime")}:bun test tests/platform/planning-ledger-projection.test.ts tests/platform/tasks-lifecycle.test.ts`);
      const summary = JSON.parse(readFileSync(join(artifactDir, "summary.json"), "utf8")) as { proof?: string };
      expect(summary.proof).toBe("planning-ledger-lifecycle");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("fails without summary path", () => {
    expect(main(["summarize"])).toBe(1);
  });

  test("prints run help without starting proof", () => {
    expect(main(["run", "--help"])).toBe(0);
  });
});
