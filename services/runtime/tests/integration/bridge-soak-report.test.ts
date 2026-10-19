import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, test } from "bun:test";

import { summarizeBridgeSoakReports } from "../../src/admin/migration/bridge-soak-report.ts";

const workspace = mkdtempSync(join(tmpdir(), "datacore-bridge-soak-report-"));

afterAll(() => {
  rmSync(workspace, { force: true, recursive: true });
});

describe("bridge soak report summary", () => {
  test("summarizes all-ok parity reports cleanly", () => {
    const inputs = [
      {
        file: join(workspace, "2026-04-26.json"),
        report: {
          legacyOnly: [],
          legacyQuarantineCount: 0,
          legacyTranslatedCount: 12,
          matchedDigests: 12,
          runtimeOnly: [],
          runtimeReadCount: 12,
          status: "ok",
        },
      },
      {
        file: join(workspace, "2026-04-27.json"),
        report: {
          legacyOnly: [],
          legacyQuarantineCount: 0,
          legacyTranslatedCount: 10,
          matchedDigests: 10,
          runtimeOnly: [],
          runtimeReadCount: 10,
          status: "ok",
        },
      },
    ];

    const summary = summarizeBridgeSoakReports(inputs);

    expect(summary.status).toBe("ok");
    expect(summary.reportCount).toBe(2);
    expect(summary.okCount).toBe(2);
    expect(summary.driftCount).toBe(0);
    expect(summary.driftFiles).toEqual([]);
    expect(summary.totals.matchedDigests).toBe(22);
  });

  test("surfaces drift files and event counts", () => {
    const summary = summarizeBridgeSoakReports([
      {
        file: join(workspace, "2026-04-28.json"),
        report: {
          legacyOnly: [{ count: 2 }, { count: 1 }],
          legacyQuarantineCount: 1,
          legacyTranslatedCount: 20,
          matchedDigests: 17,
          runtimeOnly: [{ count: 3 }],
          runtimeReadCount: 20,
          status: "drift",
        },
      },
    ]);

    expect(summary.status).toBe("drift");
    expect(summary.reportCount).toBe(1);
    expect(summary.okCount).toBe(0);
    expect(summary.driftCount).toBe(1);
    expect(summary.driftFiles[0]?.legacyOnlyCount).toBe(3);
    expect(summary.driftFiles[0]?.runtimeOnlyCount).toBe(3);
    expect(summary.totals.legacyQuarantineCount).toBe(1);
  });
});
