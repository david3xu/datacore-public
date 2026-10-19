import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { prettyJson } from "@datacore/workspace-tooling/json";

export interface HostedWorker {
  readonly executor_id: string;
  readonly agent_id: string;
  readonly cli: string;
  readonly model_alias: string;
  readonly mcp_tool_bundle: string;
  readonly phases: readonly string[];
  readonly is_default: boolean;
}

export interface HostedWorkerManifest {
  readonly schema_version: 1;
  readonly workers: readonly HostedWorker[];
}

export interface GeneratedHostedConfig {
  readonly coordinatorExecutors: string;
  readonly runtimeWorkerRegistry: string;
  readonly hostWorkerBridgeEnv: string;
}

const repositoryRoot = resolve(import.meta.dir, "../../..");
export const DEFAULT_MANIFEST_PATH = join(repositoryRoot, "infra/hosted/dcp2-worker-fleet.json");

const COORDINATOR_BRIDGE_COMMAND = [
  "/bin/sh",
  "/opt/datacore-platform/deploy/workers/ai-team/dispatch-via-host-bridge.sh",
] as const;
const COORDINATOR_BRIDGE_ENV_ALLOWLIST = [
  "DATACORE_RUNTIME_BEARER_TOKEN",
  "DATACORE_WORKER_BRIDGE_TOKEN",
  "DATACORE_WORKER_BRIDGE_URL",
  "WORKER_RUNTIME_TOKEN",
  "WORKER_RUNTIME_URL",
] as const;

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Hosted worker manifest field "${field}" must be a non-empty string.`);
  }
  return value.trim();
}

function readManifest(value: unknown): HostedWorkerManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Hosted worker manifest must be a JSON object.");
  }
  const raw = value as Record<string, unknown>;
  if (raw.schema_version !== 1 || !Array.isArray(raw.workers) || raw.workers.length === 0) {
    throw new Error('Hosted worker manifest must have schema_version 1 and a non-empty "workers" array.');
  }

  const workers = raw.workers.map((entry, index): HostedWorker => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`Hosted worker at index ${index} must be a JSON object.`);
    }
    const worker = entry as Record<string, unknown>;
    if (!Array.isArray(worker.phases) || worker.phases.length === 0) {
      throw new Error(`Hosted worker at index ${index} must have a non-empty phases array.`);
    }
    if (typeof worker.is_default !== "boolean") {
      throw new Error(`Hosted worker at index ${index} must set is_default to a boolean.`);
    }
    return {
      executor_id: requiredString(worker.executor_id, `workers[${index}].executor_id`),
      agent_id: requiredString(worker.agent_id, `workers[${index}].agent_id`),
      cli: requiredString(worker.cli, `workers[${index}].cli`),
      model_alias: requiredString(worker.model_alias, `workers[${index}].model_alias`),
      mcp_tool_bundle: requiredString(worker.mcp_tool_bundle, `workers[${index}].mcp_tool_bundle`),
      phases: worker.phases.map((phase, phaseIndex) => requiredString(phase, `workers[${index}].phases[${phaseIndex}]`)),
      is_default: worker.is_default,
    };
  });

  const executorIds = new Set<string>();
  const agentIds = new Set<string>();
  const defaultsByPhase = new Map<string, number>();
  for (const worker of workers) {
    if (executorIds.has(worker.executor_id)) throw new Error(`Duplicate hosted executor_id: ${worker.executor_id}`);
    if (agentIds.has(worker.agent_id)) throw new Error(`Duplicate hosted agent_id: ${worker.agent_id}`);
    executorIds.add(worker.executor_id);
    agentIds.add(worker.agent_id);
    if (worker.is_default) {
      for (const phase of worker.phases) defaultsByPhase.set(phase, (defaultsByPhase.get(phase) ?? 0) + 1);
    }
  }
  for (const phase of new Set(workers.flatMap((worker) => worker.phases))) {
    if (defaultsByPhase.get(phase) !== 1) {
      throw new Error(`Hosted worker phase "${phase}" must have exactly one default executor.`);
    }
  }

  return { schema_version: 1, workers };
}

export function loadHostedWorkerManifest(path = DEFAULT_MANIFEST_PATH): HostedWorkerManifest {
  return readManifest(JSON.parse(readFileSync(path, "utf8")) as unknown);
}

export function renderHostWorkerBridgeEnv(
  configDir = "~/.config/datacore/dcp2-host-worker-bridge",
  manifestInput: unknown = JSON.parse(readFileSync(DEFAULT_MANIFEST_PATH, "utf8")) as unknown,
): string {
  const manifest = readManifest(manifestInput);
  const servedAgents = manifest.workers.map((worker) => worker.agent_id).join(",");
  return [
    "# Generated from infra/hosted/dcp2-worker-fleet.json. Do not add secrets here.",
    "# Fill the Runtime and bridge credentials plus the exact Runtime project workspace map.",
    "DATACORE_RUNTIME_URL=",
    "DATACORE_RUNTIME_BEARER_TOKEN=",
    "DATACORE_WORKER_BRIDGE_AGENT_ID=",
    "DATACORE_WORKER_BRIDGE_TOKEN=",
    "DATACORE_WORKER_BRIDGE_POLL_ENABLED=true",
    `DATACORE_WORKER_BRIDGE_SERVED_AGENTS=${servedAgents}`,
    `DATACORE_WORKER_BRIDGE_BIND=${LOCAL_LOOPBACK_HOST}`,
    "DATACORE_WORKER_BRIDGE_PORT=43196",
    "DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS=5000",
    "DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS=2.0",
    `DATACORE_WORKER_PROJECT_WORKSPACES='{"<runtime-project-name>":"/absolute/path/to/workspace"}'`,
    `DATACORE_WORKER_REGISTRY_PATH=${JSON.stringify(`${configDir}/worker-registry.json`)}`,
    `DATACORE_WORKER_PRESENCE_PATH=${JSON.stringify(`${configDir}/worker-presence.json`)}`,
    `DATACORE_WORKER_BRIDGE_STATE_DIR=${JSON.stringify(`${configDir}/state`)}`,
    "",
  ].join("\n");
}

export function renderHostedConfig(manifestInput: unknown): GeneratedHostedConfig {
  const manifest = readManifest(manifestInput);
  const executors = manifest.workers.map((worker) => ({
    executor_id: worker.executor_id,
    mode: "cli",
    target_agent: worker.agent_id,
    dispatch_mode: "pull",
    ...(worker.is_default ? { is_default: true } : {}),
    mcp_tool_bundles: [worker.mcp_tool_bundle],
    phases: worker.phases,
    command: COORDINATOR_BRIDGE_COMMAND,
    env_allowlist: COORDINATOR_BRIDGE_ENV_ALLOWLIST,
    timeout_seconds: 30,
    retry_budget: 1,
    max_parallelism: 1,
    working_directory: ".",
  }));
  const registry = {
    workers: manifest.workers.map((worker) => ({
      agent_id: worker.agent_id,
      cli: worker.cli,
      model_alias: worker.model_alias,
      phases: worker.phases,
    })),
  };
  return {
    coordinatorExecutors: `${prettyJson(executors)}\n`,
    runtimeWorkerRegistry: `${prettyJson(registry)}\n`,
    hostWorkerBridgeEnv: renderHostWorkerBridgeEnv(undefined, manifest),
  };
}

export function generateHostedConfig(manifestPath = DEFAULT_MANIFEST_PATH): GeneratedHostedConfig {
  return renderHostedConfig(JSON.parse(readFileSync(manifestPath, "utf8")) as unknown);
}

export function hostedGeneratedFiles(): Readonly<Record<string, string>> {
  const generated = generateHostedConfig();
  return {
    "infra/hosted/coordinator-executors.dcp2.json": generated.coordinatorExecutors,
    "infra/hosted/runtime-worker-registry.dcp2.json": generated.runtimeWorkerRegistry,
    "infra/hosted/host-worker-bridge.dcp2.env.example": generated.hostWorkerBridgeEnv,
  };
}

export function writeHostedGeneratedFiles(root = repositoryRoot): void {
  for (const [relativePath, contents] of Object.entries(hostedGeneratedFiles())) {
    const path = join(root, relativePath);
    writeFileSync(path, contents, "utf8");
  }
}

export function checkHostedGeneratedFiles(root = repositoryRoot): readonly string[] {
  return Object.entries(hostedGeneratedFiles())
    .filter(([relativePath, expected]) => {
      try {
        return readFileSync(join(root, relativePath), "utf8") !== expected;
      } catch {
        return true;
      }
    })
    .map(([relativePath]) => relativePath);
}

export function generatedConfigDirectoryForHome(home: string): string {
  return resolve(home, ".config/datacore/dcp2-host-worker-bridge");
}

if (import.meta.main) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "--write" && args.length === 0) {
    writeHostedGeneratedFiles();
    console.log("Wrote generated dcp2 hosted configuration files.");
  } else if (mode === "--check" && args.length === 0) {
    const drift = checkHostedGeneratedFiles();
    if (drift.length > 0) {
      console.error(`Generated hosted configuration is stale: ${drift.join(", ")}`);
      console.error("Run: bun run infra/hosted/config/generate.ts --write");
      process.exitCode = 1;
    } else {
      console.log("Generated dcp2 hosted configuration is current.");
    }
  } else {
    console.error("Usage: bun run infra/hosted/config/generate.ts --write|--check");
    process.exitCode = 2;
  }
}
