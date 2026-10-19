import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { prepareEnvFile, updateEnvContent } from "./files-env";
import { writeSummary } from "./files-output";

describe("front-door file module boundaries", () => {
  test("prepareEnvFile requires required port args", () => {
    const root = join(tmpdir(), `datacore-front-door-files-env-${crypto.randomUUID()}`);
    const envPath = join(root, ".env");
    mkdirSync(root, { recursive: true });
    try {
      writeFileSync(envPath, "DATACORE_HTTP_PORT=1\n", "utf8");
      expect(() => prepareEnvFile(envPath, { "runtime-port": "2" }, "proof-project")).toThrow("is required");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("prepareEnvFile updates and appends env values", () => {
    const root = join(tmpdir(), `datacore-front-door-files-env-update-${crypto.randomUUID()}`);
    const envPath = join(root, ".env");
    mkdirSync(root, { recursive: true });
    try {
      writeFileSync(envPath, "DATACORE_HTTP_PORT=1\n", "utf8");
      prepareEnvFile(envPath, {
        "runtime-port": "2001",
        "coordinator-port": "2002",
        "gateway-port": "2003",
        "provider-port": "2004",
        "worker-bridge-port": "2005",
      }, "proof-project");
      const content = readFileSync(envPath, "utf8");
      expect(content).toContain("DATACORE_HTTP_PORT=2001\n");
      expect(content).toContain("DATACORE_COORDINATOR_PROJECT_SCOPE=proof-project\n");
      expect(content).toContain("DATACORE_WORKER_BRIDGE_PORT=2005\n");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("writeSummary fails when required fields are missing", () => {
    const root = join(tmpdir(), `datacore-front-door-summary-${crypto.randomUUID()}`);
    const summaryPath = join(root, "summary.json");
    mkdirSync(root, { recursive: true });
    try {
      expect(() => writeSummary(summaryPath, { project: "demo" })).toThrow("is required");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("updateEnvContent retains newline and appends missing keys", () => {
    expect(updateEnvContent("A=1\n", { B: "2" })).toBe("A=1\nB=2\n");
  });
});
