import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { basicLocalEntryStatusScriptPath } from "../../src/local-entry/constants";
import { createDoctorRunPlan } from "../../src/local-entry/doctor-run";
import { createDoctorSummary } from "../../src/local-entry/doctor-summary";

function writeRootEnv(root: string): void {
  writeFileSync(
    join(root, ".env"),
    [
      "DATACORE_HTTP_PORT=43123",
      "COORDINATOR_HTTP_PORT=44110",
      "GATEWAY_HTTP_PORT=4210",
    ].join("\n") + "\n",
    "utf8",
  );
}

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-basic-local-entry-doctor-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeJson(path: string, payload: unknown): void {
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

describe("basic local-entry doctor summary", () => {
  test("reports ready when status and product doctor are healthy", () => {
    const root = tempDir();
    try {
      const statusPath = join(root, "status.json");
      const doctorSummaryPath = join(root, "doctor-summary.json");
      const bundleScanPath = join(root, "support-bundle-scan.json");
      writeJson(statusPath, { status: "ok" });
      writeJson(doctorSummaryPath, { verdict: "ready" });
      writeJson(bundleScanPath, { bundle: "/tmp/support.tar.gz" });

      expect(
        createDoctorSummary({
          outputPath: join(root, "summary.json"),
          statusPath,
          doctorSummaryPath,
          bundleScanPath,
          claudeCodeAuditStatus: "skipped",
          claudeCodeAuditPath: "",
        }),
      ).toEqual({
        verdict: "ready",
        basic_local_entry_status: statusPath,
        product_doctor_summary: doctorSummaryPath,
        support_bundle_scan: bundleScanPath,
        support_bundle: "/tmp/support.tar.gz",
        claude_code_audit: null,
        claude_code_audit_status: "skipped",
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("preserves warning verdict and blocks unhealthy status", () => {
    const root = tempDir();
    try {
      const statusPath = join(root, "status.json");
      const doctorSummaryPath = join(root, "doctor-summary.json");
      const bundleScanPath = join(root, "support-bundle-scan.json");
      writeJson(statusPath, { status: "ok" });
      writeJson(doctorSummaryPath, { verdict: "warning" });
      writeJson(bundleScanPath, {});
      expect(createDoctorSummary({ outputPath: join(root, "summary.json"), statusPath, doctorSummaryPath, bundleScanPath, claudeCodeAuditStatus: "ok", claudeCodeAuditPath: "/tmp/audit.json" }).verdict).toBe("warning");

      writeJson(statusPath, { status: "blocked" });
      expect(createDoctorSummary({ outputPath: join(root, "summary.json"), statusPath, doctorSummaryPath, bundleScanPath, claudeCodeAuditStatus: "ok", claudeCodeAuditPath: "/tmp/audit.json" }).verdict).toBe("blocked");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("builds the doctor run plan with optional audit and ci flags", () => {
    const root = tempDir();
    try {
      writeRootEnv(root);
      const plan = createDoctorRunPlan({
        rootDir: root,
        artifactDir: join(root, ".tmp", "basic-local-entry"),
        doctorDir: join(root, ".tmp", "basic-local-entry", "product-doctor"),
        checkLiveConfig: true,
        checkClaudeCode: true,
        ci: true,
        skipProductHealth: true,
      });

      expect(plan.statusCommand).toEqual([
        "bash",
        basicLocalEntryStatusScriptPath(root),
        "--output-dir",
        join(root, ".tmp", "basic-local-entry"),
        "--check-live-config",
      ]);
      expect(plan.productDoctorCommand).toContain("--skip-product-health");
      expect(plan.productDoctorCommand).toContain("--ci");
      expect(plan.claudeCodeAuditCommand).not.toBeNull();
      expect(plan.claudeCodeAuditPath).toBe(join(root, ".tmp", "basic-local-entry", "claude-code-audit", "summary.json"));
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
