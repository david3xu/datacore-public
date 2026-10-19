import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readReadinessEvents, recordReadinessEvent, summarizeReadinessEvents } from "../../src/product-readiness/events.ts";

describe("product-health events", () => {
  test("records stable JSONL and summarizes verdicts", () => {
    const dir = mkdtempSync(join(tmpdir(), "datacore-health-events-"));
    try {
      const eventsPath = join(dir, "events.jsonl");
      recordReadinessEvent(eventsPath, { gate: "docs", status: "pass", severity: "blocked", command: "true", log: "docs.log", message: "passed" });
      recordReadinessEvent(eventsPath, { gate: "bundle", status: "fail", severity: "warning", command: "false", log: "bundle.log", message: "failed" });

      expect(readFileSync(eventsPath, "utf8").trim().split("\n")).toHaveLength(2);
      const events = readReadinessEvents(eventsPath);
      expect(summarizeReadinessEvents(events, false).verdict).toBe("warning");
      expect(summarizeReadinessEvents(events, true).verdict).toBe("blocked");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
