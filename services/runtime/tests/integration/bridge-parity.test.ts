import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, test } from "bun:test";

import { compareBridgeParity } from "../../src/admin/migration/bridge-parity.ts";

const workspace = mkdtempSync(join(tmpdir(), "datacore-bridge-parity-"));

afterAll(() => {
  rmSync(workspace, { force: true, recursive: true });
});

describe("bridge parity check", () => {
  test("reports ok when normalized legacy and runtime snapshots match", () => {
    const legacyPath = join(workspace, "legacy-ok.jsonl");
    const runtimePath = join(workspace, "runtime-ok.json");

    writeFileSync(
      legacyPath,
      [
        JSON.stringify({
          _event_id: "11111111-1111-4111-8111-111111111111",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:00:00.000Z",
          content: "Keep runtime surface narrow",
          project: "datacore",
          context: {
            rationale: "Commercial runtime surface stays narrow; compatibility belongs in admin migration code.",
            task_id: "DCR-DF4",
          },
          source: "claude.ai",
          type: "decision",
        }),
        JSON.stringify({
          _event_id: "22222222-2222-4222-8222-222222222222",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:01:00.000Z",
          content: "Bridge implemented and ready for soak.",
          context: {
            assigned_to: "claude-code",
            project: "datacore",
            status: "completed",
            summary: "Mirror legacy helper writes into runtime",
            task_id: "DCR-DF4",
          },
          source: "claude.ai",
          type: "task_completed",
        }),
        "",
      ].join("\n"),
      "utf8",
    );

    writeFileSync(
      runtimePath,
      JSON.stringify(
        {
          events: [
            {
              content: "Keep runtime surface narrow",
              context: {
                legacy_tool: "save_decision",
                rationale: "Commercial runtime surface stays narrow; compatibility belongs in admin migration code.",
                task_id: "DCR-DF4",
              },
              event_id: "runtime-1",
              project: "datacore",
              source: "claude-desktop",
              timestamp: "2026-04-26T02:00:00.000Z",
              type: "decision",
            },
            {
              content: "Bridge implemented and ready for soak.",
              context: {
                assigned_to: "claude-code",
                status: "completed",
                summary: "Mirror legacy helper writes into runtime",
                task_id: "DCR-DF4",
              },
              event_id: "runtime-2",
              project: "datacore",
              source: "claude-desktop",
              timestamp: "2026-04-26T02:00:01.000Z",
              type: "task_complete",
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    const report = compareBridgeParity({
      defaultProject: "datacore",
      legacyInputPaths: [legacyPath],
      runtimeInputPaths: [runtimePath],
    });

    expect(report.status).toBe("ok");
    expect(report.legacyOnly).toEqual([]);
    expect(report.runtimeOnly).toEqual([]);
    expect(report.legacyTranslatedCount).toBe(2);
    expect(report.runtimeReadCount).toBe(2);
  });

  test("reports drift when runtime is missing a normalized legacy event", () => {
    const legacyPath = join(workspace, "legacy-drift.jsonl");
    const runtimePath = join(workspace, "runtime-drift.json");

    writeFileSync(
      legacyPath,
      `${JSON.stringify({
        _event_id: "33333333-3333-4333-8333-333333333333",
        _source: "codex-session",
        _timestamp: "2026-04-02T00:00:00.000Z",
        content: "Bridge the culled helpers; do not reopen them as product MCP tools.",
        context: {
          task_id: "DCR-DF4",
        },
        source: "codex-session",
        type: "lesson",
      })}\n`,
      "utf8",
    );

    writeFileSync(
      runtimePath,
      JSON.stringify({ events: [] }, null, 2),
      "utf8",
    );

    const report = compareBridgeParity({
      defaultProject: "datacore",
      legacyInputPaths: [legacyPath],
      runtimeInputPaths: [runtimePath],
    });

    expect(report.status).toBe("drift");
    expect(report.legacyOnly).toHaveLength(1);
    expect(report.runtimeOnly).toEqual([]);
    expect(report.legacyOnly[0]?.example.type).toBe("lesson");
  });
});
