import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTaskDrafts } from "../../src/product-health/task-drafts.ts";

describe("product-health task drafts", () => {
  test("creates task hints from failed gates through the artifact flow", () => {
    const root = mkdtempSync(join(tmpdir(), "datacore-task-drafts-test-"));
    try {
      const events = join(root, "events.jsonl");
      const summary = join(root, "summary.json");
      const jsonOut = join(root, "task-drafts.json");
      const markdownOut = join(root, "task-drafts.md");
      writeFileSync(events, [
        {
          command: "cd services/runtime && bun test",
          gate: "runtime fast tests",
          log: ".tmp/product-health/runtime.log",
          message: "failed",
          severity: "blocked",
          status: "fail",
        },
        { gate: "!!!", status: "fail", severity: "warning", message: "needs a safe slug" },
        {
          command: "docker build .",
          gate: "Docs / Link Drift!",
          status: "fail",
          severity: "blocked",
          message: "build failed",
        },
      ].map((event) => JSON.stringify(event)).join("\n") + "\n", "utf8");
      writeFileSync(summary, '{"verdict":"blocked"}\n', "utf8");

      const result = createTaskDrafts({ events, jsonOut, markdownOut, summary });
      const [runtimeDraft, unknownDraft, dockerDraft] = JSON.parse(readFileSync(jsonOut, "utf8")).tasks;

      expect(result.draftCount).toBe(3);
      expect(runtimeDraft.task_id_hint).toMatch(/^DCP-PH2-\d{14}-01-runtime-fast-tests$/);
      expect(runtimeDraft.owner_hint).toBe("runtime");
      expect(runtimeDraft.evidence.source).toBe("scripts/product-health.sh");
      expect(unknownDraft.owner_hint).toBe("platform-root");
      expect(unknownDraft.task_id_hint).toMatch(/-gate$/);
      expect(dockerDraft.owner_hint).toBe("docs");
      expect(dockerDraft.task_id_hint).toMatch(/-docs-link-drift$/);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("writes empty draft artifacts when no gates failed", () => {
    const root = mkdtempSync(join(tmpdir(), "datacore-task-drafts-test-"));
    try {
      const events = join(root, "events.jsonl");
      const summary = join(root, "summary.json");
      const jsonOut = join(root, "task-drafts.json");
      const markdownOut = join(root, "task-drafts.md");
      writeFileSync(
        events,
        '{"gate":"docs guard","status":"pass","severity":"info","message":"passed"}\n',
        "utf8",
      );
      writeFileSync(summary, '{"verdict":"ready"}\n', "utf8");

      const result = createTaskDrafts({ events, jsonOut, markdownOut, summary });
      expect(result.draftCount).toBe(0);
      expect(JSON.parse(readFileSync(jsonOut, "utf8")).tasks).toEqual([]);
      expect(readFileSync(markdownOut, "utf8")).toContain("No failed product-health gates were found.");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
