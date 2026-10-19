import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { buildSupportBundle } from "../../src/product-health/support-bundle.ts";
import { isSensitivePath } from "../../src/sensitivity.ts";

describe("product-health support bundle", () => {
  test("denies generated tokens and raw memory artifacts", () => {
    const denied = [
      "generated/client-tokens.env",
      "generated/azure-worker-registry.json",
      "runtime-data/events.db",
      "memory-capture-output.json",
      "memory_observation_output.json",
      "relevance-projection.json",
      "relevance_projection_manifest.json",
      "raw-transcript.json",
      "tool_payload.json",
      "model-payload.json",
    ];

    for (const path of denied) {
      expect(isSensitivePath(path), path).toBe(true);
    }
  });

  test("allows documentation examples", () => {
    const allowed = [
      "docs/archive/product/memory-adapter-and-relevance-productionization-plan.md",
      "deploy/local-edition/.env.example",
      "deploy/compose/gateway.env.example",
    ];

    for (const path of allowed) {
      expect(isSensitivePath(path), path).toBe(false);
    }
  });

  test("bundle skips denied memory artifacts", () => {
    const root = mkdtempSync(join(tmpdir(), "datacore-support-bundle-test-"));
    try {
      const healthDir = join(root, "health");
      const outDir = join(root, "out");
      mkdirSync(healthDir, { recursive: true });
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(healthDir, "raw-transcript.json"), "raw prompt transcript", "utf8");
      writeFileSync(join(healthDir, "summary.json"), '{"status":"ok"}\n', "utf8");
      writeFileSync(join(healthDir, "client-tokens.env"), "token=secret", "utf8");

      const bundlePath = buildSupportBundle({ healthDir, outDir });
      expect(existsSync(bundlePath)).toBe(true);

      const list = spawnSync("tar", ["-tzf", bundlePath], { encoding: "utf8" });
      expect(list.status).toBe(0);
      expect(list.stdout).toContain("product-health/summary.json");
      expect(list.stdout).toContain("product-health/support-bundle-manifest.json");
      expect(list.stdout).not.toContain("raw-transcript.json");
      expect(list.stdout).not.toContain("client-tokens.env");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
