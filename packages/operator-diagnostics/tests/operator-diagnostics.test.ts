import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSensitivePath } from "../src/sensitivity.ts";
import {
  createTaskDrafts,
  type TaskDraftProfile,
  writeTaskDraftFiles,
} from "../src/product-readiness/task-drafts.ts";

const profile: TaskDraftProfile = {
  acceptanceCriteria: (_event, gate) => [`${gate} passes.`],
  emptyMessage: "No failed gates.",
  evidence: (event) => ({ gate: String(event.gate ?? ""), message: String(event.message ?? "") }),
  idPrefix: "DCP-TEST",
  summary: (event) => String(event.message ?? "failed"),
  title: (gate) => `Fix ${gate}`,
  verdictLabel: "Test Diagnostics",
};

describe("operator diagnostics", () => {
  test("uses one sensitivity policy for support bundles", () => {
    expect(isSensitivePath("generated/client-tokens.env")).toBe(true);
    expect(isSensitivePath("runtime-data/events.db")).toBe(true);
    expect(isSensitivePath("deploy/compose/.env.example")).toBe(false);
  });

  test("creates deterministic diagnostic task drafts", () => {
    const drafts = createTaskDrafts([
      { gate: "Gateway Ready", message: "failed", status: "fail" },
      { gate: "Runtime Ready", status: "pass" },
    ], profile, "20260503000000");

    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.task_id_hint).toBe("DCP-TEST-20260503000000-01-gateway-ready");
    expect(drafts[0]?.owner_hint).toBe("gateway");
    const root = mkdtempSync(join(tmpdir(), "datacore-drafts-test-"));
    try {
      const markdownPath = join(root, "task-drafts.md");
      writeTaskDraftFiles({
        jsonPath: join(root, "task-drafts.json"),
        markdownPath,
        profile,
        summary: { verdict: "blocked" },
        tasks: drafts,
      });
      expect(readFileSync(markdownPath, "utf8")).toContain("# Test Diagnostics Task Drafts");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
