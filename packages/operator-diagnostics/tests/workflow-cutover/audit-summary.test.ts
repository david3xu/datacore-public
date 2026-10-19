import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuditSummary, createMissingReportSummary } from "../../src/workflow-cutover/audit/builders";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-cutover-audit-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("cutover audit bundle summary", () => {
  test("summarizes selected client readiness", () => {
    const root = tempDir();
    try {
      const rawReportPath = join(root, "raw.json");
      writeFileSync(rawReportPath, `${JSON.stringify({ generatedAt: "now", overallStatus: "blocked", clients: [{ client: "claude", status: "ok" }, { client: "codex", status: "blocked" }] })}\n`, "utf8");
      const summary = createAuditSummary({
        rawReportPath,
        summaryPath: join(root, "summary.json"),
        expectedUrl: "http://runtime/mcp",
        requiredToolsPath: "/tmp/tools.json",
        auditStdoutPath: join(root, "stdout.json"),
        auditStderrPath: join(root, "stderr.txt"),
        requestedClients: ["claude", "missing"],
      });
      expect(summary.status).toBe("blocked");
      expect(summary.ready_clients).toEqual(["claude"]);
      expect(summary.missing_clients).toEqual(["missing"]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("creates missing report error summary", () => {
    expect(createMissingReportSummary({ summaryPath: "/tmp/summary.json", expectedUrl: "u", requiredToolsPath: "tools", rawReportPath: "raw", auditStdoutPath: "out", auditStderrPath: "err", auditExitCode: 9 })).toEqual({
      status: "error",
      reason: "Runtime cutover audit set did not produce a report artifact.",
      expected_url: "u",
      required_tools_path: "tools",
      raw_report_path: "raw",
      audit_stdout_path: "out",
      audit_stderr_path: "err",
      audit_exit_code: 9,
    });
  });
});
