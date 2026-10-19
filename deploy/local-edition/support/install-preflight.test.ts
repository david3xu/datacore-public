import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { formatPreflightReport, runInstallPreflight } from "./install-preflight";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

function tempBundle(): string {
  const dir = mkdtempSync(join(tmpdir(), "install-preflight-test-"));
  tempDirs.push(dir);
  return dir;
}

/**
 * Write a fully-populated .env that would pass every pre-flight
 * check. Individual tests then mutate one field at a time to
 * exercise each check's failure path. Pinning the baseline like
 * this means an added check that breaks the baseline immediately
 * shows up as test failures across the suite.
 */
function writeGoodEnv(bundleDir: string, overrides: Record<string, string> = {}): void {
  const password = "a".repeat(64);
  const values: Record<string, string> = {
    DATACORE_HOME: bundleDir,
    DATACORE_HTTP_PORT: "53123",
    COORDINATOR_HTTP_PORT: "54110",
    GATEWAY_HTTP_PORT: "5210",
    PROVIDER_STUB_PORT: "53111",
    DATACORE_WORKER_BRIDGE_PORT: "43196",
    DATACORE_POSTGRES_PORT: "5432",
    DATACORE_COORDINATOR_AGENT_ID: "coordinator-main",
    DATACORE_LOCAL_WORKER_AGENT_ID: "local-worker",
    DATACORE_GATEWAY_AGENT_ID: "datacore-gateway",
    DATACORE_GATEWAY_CALLER_AGENT_ID: "agent-alpha",
    DATACORE_CLAUDE_DESKTOP_AGENT_ID: "claude-desktop-local-20260607",
    DATACORE_CLAUDE_CODE_AGENT_ID: "claude-code-local-20260607",
    POSTGRES_PASSWORD: password,
    DATACORE_HTTP_API_KEY: "b".repeat(64),
    DATACORE_ENCRYPTION_KEY: "c".repeat(64),
    PROVIDER_STUB_API_KEY: "d".repeat(64),
    DATACORE_WORKER_BRIDGE_TOKEN: "e".repeat(64),
    DATACORE_DATABASE_URL: `postgres://datacore:${password}@postgres:5432/datacore`,
    DATACORE_RUNTIME_IMAGE: "datacore-local-runtime:0.1.36",
    DATACORE_COORDINATOR_IMAGE: "datacore-local-coordinator:0.1.36",
    DATACORE_GATEWAY_IMAGE: "datacore-local-gateway:0.1.36",
    POSTGRES_IMAGE: "postgres:16-alpine",
    DATACORE_COORDINATOR_PROJECT_SCOPE: "*",
    DATACORE_STORAGE_BACKEND: "postgres",
    DATACORE_SEARCH_BACKEND: "postgres",
    DATACORE_MEMORY_CAPTURE_ENABLED: "true",
    DATACORE_LOCAL_EDITION_VERSION: "0.1.36",
    DATACORE_WORKER_PROJECT_WORKSPACES: JSON.stringify({ "test-project": "/tmp/test-workspace" }),
  };
  for (const [k, v] of Object.entries(overrides)) values[k] = v;
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}`);
  writeFileSync(join(bundleDir, ".env"), lines.join("\n") + "\n", "utf8");
}

describe("install pre-flight", () => {
  describe("happy path", () => {
    test("passes every check on a fully-populated .env", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir);
      const report = runInstallPreflight(bundleDir);
      // Capture failures into the assertion message so a test failure
      // identifies WHICH check broke instead of just reporting a count.
      const failed = report.checks.filter((c) => c.status === "fail");
      expect({ count: report.fail, failed }).toEqual({ count: 0, failed: [] });
      // Sanity: at least one check ran (the suite has substance).
      expect(report.ok).toBeGreaterThan(10);
    });
  });

  describe("structural failures (bundle / env file)", () => {
    test("missing bundleDir → single failed check, no crash", () => {
      const report = runInstallPreflight("/this/path/does/not/exist/anywhere");
      expect(report.fail).toBe(1);
      expect(report.checks[0]?.name).toBe("preflight:bundle_dir");
    });

    test("missing .env file → single failed check, no crash", () => {
      const bundleDir = tempBundle();
      const report = runInstallPreflight(bundleDir);
      expect(report.fail).toBe(1);
      expect(report.checks[0]?.name).toBe("preflight:env_file");
    });

    test("malformed .env (missing required keys) → fail at env_readable", () => {
      const bundleDir = tempBundle();
      // .env with only one key — readInstallEnv throws on missing fields.
      writeFileSync(join(bundleDir, ".env"), "DATACORE_HOME=/tmp\n", "utf8");
      const report = runInstallPreflight(bundleDir);
      expect(report.fail).toBe(1);
      expect(report.checks[0]?.name).toBe("preflight:env_readable");
    });
  });

  describe("agent-ID checks", () => {
    test("empty DATACORE_COORDINATOR_AGENT_ID fails with actionable remediation", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, { DATACORE_COORDINATOR_AGENT_ID: "" });
      const report = runInstallPreflight(bundleDir);
      // Empty required-string fails readInstallEnv's typed check
      // before pre-flight gets to the agent-id-specific check, so we
      // see the structural env_readable failure. Either failure mode
      // is acceptable; what matters is that the install does not
      // silently proceed with an empty required field.
      expect(report.fail).toBeGreaterThan(0);
      const failed = report.checks.filter((c) => c.status === "fail");
      expect(failed.some((c) => c.name.includes("env_readable") || c.name.includes("DATACORE_COORDINATOR_AGENT_ID"))).toBe(true);
    });
  });

  describe("secret / placeholder checks", () => {
    test("POSTGRES_PASSWORD with 'change-me-' prefix fails", () => {
      const bundleDir = tempBundle();
      // Keep DATACORE_DATABASE_URL in sync so we test only the
      // placeholder check (otherwise both flag, and we can't tell
      // them apart).
      const placeholder = "change-me-generate-a-password";
      writeGoodEnv(bundleDir, {
        POSTGRES_PASSWORD: placeholder,
        DATACORE_DATABASE_URL: `postgres://datacore:${placeholder}@postgres:5432/datacore`,
      });
      const report = runInstallPreflight(bundleDir);
      const placeholderFail = report.checks.find((c) => c.name === "preflight:secret:POSTGRES_PASSWORD");
      expect(placeholderFail?.status).toBe("fail");
      expect(placeholderFail?.detail).toContain("change-me-");
    });

    test("DATACORE_HTTP_API_KEY with 'change-me-' prefix fails", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, { DATACORE_HTTP_API_KEY: "change-me-generate-a-secret" });
      const report = runInstallPreflight(bundleDir);
      const found = report.checks.find((c) => c.name === "preflight:secret:DATACORE_HTTP_API_KEY");
      expect(found?.status).toBe("fail");
    });
  });

  describe("database URL ↔ password consistency", () => {
    test("DATACORE_DATABASE_URL password mismatch with POSTGRES_PASSWORD fails", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, {
        POSTGRES_PASSWORD: "a".repeat(64),
        DATACORE_DATABASE_URL: `postgres://datacore:${"b".repeat(64)}@postgres:5432/datacore`,
      });
      const report = runInstallPreflight(bundleDir);
      const found = report.checks.find((c) => c.name === "preflight:database_url:matches_password");
      expect(found?.status).toBe("fail");
      expect(found?.remediation).toContain("ensureLocalEnv");
    });
  });

  describe("image-tag placeholder checks", () => {
    test("unsubstituted DATACORE_RUNTIME_IMAGE placeholder fails", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, { DATACORE_RUNTIME_IMAGE: "datacore-local-runtime:__DATACORE_RUNTIME_VERSION__" });
      const report = runInstallPreflight(bundleDir);
      const found = report.checks.find((c) => c.name === "preflight:image:DATACORE_RUNTIME_IMAGE");
      expect(found?.status).toBe("fail");
      expect(found?.detail).toContain("__");
    });

    test("real version tag passes", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, { DATACORE_RUNTIME_IMAGE: "datacore-local-runtime:0.1.36" });
      const report = runInstallPreflight(bundleDir);
      const found = report.checks.find((c) => c.name === "preflight:image:DATACORE_RUNTIME_IMAGE");
      expect(found?.status).toBe("ok");
    });
  });

  describe("DATACORE_WORKER_PROJECT_WORKSPACES checks", () => {
    test("invalid JSON fails with clear hint", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, { DATACORE_WORKER_PROJECT_WORKSPACES: "{not valid json" });
      const report = runInstallPreflight(bundleDir);
      const found = report.checks.find((c) => c.name === "preflight:worker_project_workspaces:json");
      expect(found?.status).toBe("fail");
    });

    test("empty object fails (host-bridge throws on empty)", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, { DATACORE_WORKER_PROJECT_WORKSPACES: "{}" });
      const report = runInstallPreflight(bundleDir);
      const found = report.checks.find((c) => c.name === "preflight:worker_project_workspaces:non_empty");
      expect(found?.status).toBe("fail");
    });

    test("entry with empty value fails", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, { DATACORE_WORKER_PROJECT_WORKSPACES: JSON.stringify({ "my-project": "" }) });
      const report = runInstallPreflight(bundleDir);
      const found = report.checks.find((c) => c.name === "preflight:worker_project_workspaces:entries");
      expect(found?.status).toBe("fail");
    });

    test("non-object (JSON array) fails", () => {
      const bundleDir = tempBundle();
      writeGoodEnv(bundleDir, { DATACORE_WORKER_PROJECT_WORKSPACES: "[]" });
      const report = runInstallPreflight(bundleDir);
      const found = report.checks.find((c) => c.name === "preflight:worker_project_workspaces:shape");
      expect(found?.status).toBe("fail");
    });
  });

  describe("formatPreflightReport", () => {
    test("exits 0 when no failures", () => {
      const { exitCode } = formatPreflightReport({ checks: [{ name: "x", status: "ok" }], ok: 1, fail: 0 });
      expect(exitCode).toBe(0);
    });

    test("exits 1 when any failures", () => {
      const { exitCode, text } = formatPreflightReport({
        checks: [{ name: "x", status: "fail", detail: "broken" }],
        ok: 0,
        fail: 1,
      });
      expect(exitCode).toBe(1);
      expect(text).toContain("✗");
      expect(text).toContain("FAIL");
      expect(text).toContain("broken");
    });

    test("emits a summary line with ok/fail counts", () => {
      const { text } = formatPreflightReport({
        checks: [{ name: "a", status: "ok" }, { name: "b", status: "fail", detail: "d" }],
        ok: 1,
        fail: 1,
      });
      expect(text).toContain("1 ok");
      expect(text).toContain("1 fail");
    });
  });
});
