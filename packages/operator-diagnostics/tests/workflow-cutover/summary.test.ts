import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCutoverSummary } from "../../src/workflow-cutover/builders";
import { main as summaryMain } from "../../src/workflow-cutover/main";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-coordinator-cutover-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("workflow cutover report summary", () => {
  test("rejects malformed integer evidence before writing a summary", () => {
    expect(summaryMain(["summary", "--report-exit", "12ms", "--min-days", "7"])).toBe(1);
    expect(summaryMain(["summary", "--report-exit", "0", "--min-days", "1.5"])).toBe(1);
  });

  test("summarizes a ready report", () => {
    const root = tempDir();
    try {
      const reportPath = join(root, "report.json");
      writeFileSync(reportPath, `${JSON.stringify({ verdict: "ready", fallbackCount: 0, recentDispatchStreak: 7 })}\n`, "utf8");
      const result = createCutoverSummary({
        reportPath,
        summaryPath: join(root, "summary.json"),
        latestReportPath: join(root, "latest.json"),
        stderrPath: join(root, "stderr.txt"),
        reportExitCode: 0,
        project: "project-a",
        minDays: 7,
        fallbackLogPath: "",
        runtimeUrl: "http://runtime",
        command: ["bun", "run", "cutover:report"],
      });
      expect(result.exitCode).toBe(0);
      expect(result.payload.status).toBe("ok");
      expect(result.payload.fallback_count).toBe(0);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("reports invalid JSON as error", () => {
    const root = tempDir();
    try {
      const reportPath = join(root, "report.json");
      writeFileSync(reportPath, "not json", "utf8");
      const result = createCutoverSummary({
        reportPath,
        summaryPath: join(root, "summary.json"),
        latestReportPath: join(root, "latest.json"),
        stderrPath: join(root, "stderr.txt"),
        reportExitCode: 0,
        project: "project-a",
        minDays: 7,
        fallbackLogPath: "",
        runtimeUrl: "",
        command: ["cmd"],
      });
      expect(result.exitCode).toBe(1);
      expect(result.payload.status).toBe("error");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
