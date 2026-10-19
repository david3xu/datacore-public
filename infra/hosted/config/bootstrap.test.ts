import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { parseShellEnvText } from "@datacore/workspace-tooling/env-file";
import { initializeHostedBridgeConfig, startHostedBridge } from "./bootstrap";
import { loadHostedWorkerManifest } from "./generate";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("hosted worker bridge bootstrap", () => {
  test("initializes secret-free config and state with private file permissions", async () => {
    const root = mkdtempSync(join(tmpdir(), "dcp2-host-bridge-bootstrap-"));
    temporaryDirectories.push(root);
    const configDir = join(root, "private config");

    expect(initializeHostedBridgeConfig(configDir)).toBe(resolve(configDir));
    expect(statSync(configDir).mode & 0o777).toBe(0o700);
    for (const file of ["bridge.env", "worker-registry.json", "worker-presence.json"]) {
      expect(statSync(join(configDir, file)).mode & 0o777).toBe(0o600);
    }

    const envText = readFileSync(join(configDir, "bridge.env"), "utf8");
    expect(envText).toContain("DATACORE_WORKER_BRIDGE_BIND=127.0.0.1");
    expect(envText).toContain('DATACORE_WORKER_PROJECT_WORKSPACES=\'{"<runtime-project-name>":"/absolute/path/to/workspace"}\'');
    const parsedEnv = parseShellEnvText(envText);
    expect(parsedEnv.DATACORE_WORKER_REGISTRY_PATH).toBe(`${resolve(configDir)}/worker-registry.json`);
    expect(parsedEnv.DATACORE_WORKER_PRESENCE_PATH).toBe(`${resolve(configDir)}/worker-presence.json`);

    const registry = JSON.parse(readFileSync(join(configDir, "worker-registry.json"), "utf8")) as {
      readonly workers: readonly { readonly agent_id: string }[];
    };
    const manifest = loadHostedWorkerManifest();
    expect(registry.workers.map((worker) => worker.agent_id)).toEqual(
      manifest.workers.map((worker) => worker.agent_id),
    );
    await expect(startHostedBridge(configDir)).rejects.toThrow("exact Runtime project/workspace mapping");
    expect(() => initializeHostedBridgeConfig(configDir)).toThrow("refusing to overwrite");
  });
});
