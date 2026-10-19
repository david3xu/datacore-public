import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadExecutorProfiles } from "../../../services/coordinator/src/executor/config";
import { loadRegistry } from "../../../services/runtime/src/features/workers/sources";
import {
  checkHostedGeneratedFiles,
  generateHostedConfig,
  loadHostedWorkerManifest,
  renderHostedConfig,
} from "./generate";

describe("hosted worker configuration generation", () => {
  test("projects the configured worker manifest into executor and Runtime registry files", () => {
    const manifest = loadHostedWorkerManifest();
    const generated = generateHostedConfig();
    const executors = JSON.parse(generated.coordinatorExecutors) as Array<Record<string, unknown>>;
    const registry = JSON.parse(generated.runtimeWorkerRegistry) as {
      readonly workers: readonly Record<string, unknown>[];
    };

    expect(manifest.workers).toHaveLength(22);
    expect(manifest.workers.some((worker) => worker.agent_id.includes("gpt-5.6"))).toBe(false);
    expect(
      [
        ...new Set(
          manifest.workers
            .filter((worker) => worker.cli === "codex")
            .map((worker) => worker.model_alias),
        ),
      ].sort(),
    ).toEqual(["gpt-6-astra", "gpt-6-luna", "gpt-6-sol", "gpt-6.1-sol"]);
    expect(executors.map((worker) => worker.target_agent)).toEqual(
      manifest.workers.map((worker) => worker.agent_id),
    );
    expect(registry.workers.map((worker) => worker.agent_id)).toEqual(
      manifest.workers.map((worker) => worker.agent_id),
    );
    expect(executors.every((worker) => worker.dispatch_mode === "pull")).toBe(true);
    expect(
      executors
        .filter((worker) => worker.is_default === true)
        .map((worker) => worker.target_agent),
    ).toEqual(["codex-worker@gpt-6-luna", "codex-review@gpt-6-luna"]);
    expect(generated.hostWorkerBridgeEnv).toContain("DATACORE_WORKER_BRIDGE_BIND=127.0.0.1");
    expect(generated.hostWorkerBridgeEnv).toContain(manifest.workers.map((worker) => worker.agent_id).join(","));
    expect(generated.hostWorkerBridgeEnv).not.toContain("ghp_");
    expect(generated.hostWorkerBridgeEnv).not.toContain("Bearer ");
  });

  test("generated artifacts load through the Coordinator and Runtime readers", () => {
    const generated = generateHostedConfig();
    const directory = mkdtempSync(join(tmpdir(), "dcp2-hosted-config-readers-"));
    try {
      const executorsPath = join(directory, "executors.json");
      const registryPath = join(directory, "registry.json");
      writeFileSync(executorsPath, generated.coordinatorExecutors, "utf8");
      writeFileSync(registryPath, generated.runtimeWorkerRegistry, "utf8");

      const manifest = loadHostedWorkerManifest();
      expect(loadExecutorProfiles(executorsPath)).toHaveLength(manifest.workers.length);
      expect(loadRegistry(registryPath).items.map((worker) => worker.agentId)).toEqual([
        ...manifest.workers.map((worker) => worker.agent_id),
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("requires unique workers and exactly one default for each served phase", () => {
    const manifest = JSON.parse(JSON.stringify(loadHostedWorkerManifest())) as {
      schema_version: 1;
      workers: Array<Record<string, unknown>>;
    };
    manifest.workers[2]!.agent_id = manifest.workers[1]!.agent_id;
    expect(() => renderHostedConfig(manifest)).toThrow("Duplicate hosted agent_id");

    const defaultsManifest = JSON.parse(JSON.stringify(loadHostedWorkerManifest())) as {
      schema_version: 1;
      workers: Array<Record<string, unknown>>;
    };
    const additionalReviewDefault = defaultsManifest.workers.find(
      (worker) =>
        Array.isArray(worker.phases) &&
        worker.phases.includes("review") &&
        worker.is_default !== true,
    );
    expect(additionalReviewDefault).toBeDefined();
    additionalReviewDefault!.is_default = true;
    expect(() => renderHostedConfig(defaultsManifest)).toThrow(
      'Hosted worker phase "review" must have exactly one default executor.',
    );
  });

  test("checked-in deployment artifacts match their generated source", () => {
    expect(checkHostedGeneratedFiles()).toEqual([]);
  });
});
