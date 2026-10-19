import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Doctor } from "../../src/product-doctor/doctor.ts";
import { writeTaskDrafts } from "../../src/product-doctor/task-drafts.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "datacore-product-doctor-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("product doctor gate recorder", () => {
  test("writes events and blocked summary", () => {
    const outDir = tempDir();
    const doctor = new Doctor(outDir, false);

    doctor.record("runtime ready", "pass", "blocked", "ready endpoint responded");
    doctor.record("front-door client config audit", "fail", "blocked", "failed with exit code 1", {
      log: ".tmp/product-doctor/logs/front-door.log",
    });
    const summary = doctor.writeSummary();

    expect(summary.verdict).toBe("blocked");
    expect(summary.counts).toEqual({ passed: 1, blocked: 1, warnings: 0, total: 2 });
    expect(readFileSync(join(outDir, "events.jsonl"), "utf8").trim().split("\n")).toHaveLength(2);
  });

  test("promotes warnings to blocked in CI", () => {
    const outDir = tempDir();
    const doctor = new Doctor(outDir, true);

    doctor.record("coordinator workflow cutover report", "fail", "warning", "token missing");

    expect(doctor.writeSummary().verdict).toBe("blocked");
  });
});

describe("product doctor task drafts", () => {
  test("creates task drafts for failed gates", () => {
    const outDir = tempDir();
    const doctor = new Doctor(outDir, false);
    doctor.record("gateway ready", "fail", "blocked", "ready endpoint did not respond cleanly");
    const summary = doctor.writeSummary();

    writeTaskDrafts(outDir, summary, doctor.events);
    const taskDrafts = JSON.parse(readFileSync(join(outDir, "task-drafts.json"), "utf8"));

    expect(taskDrafts.tasks).toHaveLength(1);
    expect(taskDrafts.tasks[0].owner_hint).toBe("gateway");
    expect(taskDrafts.tasks[0].acceptance_criteria[0]).toContain("gateway ready");
  });
});
