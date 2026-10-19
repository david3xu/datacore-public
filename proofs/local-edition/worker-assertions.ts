import { readFileSync } from "node:fs";
import { defaultProfileAiWorkerProfiles } from "@datacore/platform-contracts/ai-worker-catalog";
import { EXPECTED_WORKERS, mcpContent, readJsonObject, workersFromPayload, type JsonObject } from "./common";

// Select an explicit default-profile implementation. An all-model registry
// family may not declare a default model.
function expectedLiveWorker(): { readonly agentId: string; readonly launcherCli: string } {
  const primary = defaultProfileAiWorkerProfiles().find((worker) => worker.phases.includes("implementation"));
  if (!primary) {
    throw new Error("AI_WORKER_CATALOG has no default-profile worker declaring the implementation phase.");
  }
  return {
    agentId: primary.agent_id,
    launcherCli: primary.cli,
  };
}

export function assertGeneratedWorkerRegistry(path: string): void {
  const workers = workersFromPayload(readJsonObject(path));
  const agentIds = new Set(workers.map((worker) => worker.agent_id).filter((value): value is string => typeof value === "string"));
  const expectedWorkers = expectedWorkersForPayload(workers);
  if (workers.length !== expectedWorkers.size) throw new Error(`Expected ${expectedWorkers.size} workers, got ${workers.length}`);
  for (const expected of expectedWorkers) {
    if (!agentIds.has(expected)) throw new Error(`Missing generated worker: ${expected}`);
  }
  if (!workers.every((worker) => typeof worker.token === "string" && worker.token.trim().length > 0)) throw new Error("Generated workers must all have tokens");
}

export function assertRuntimeWorkerRegistry(generatedPath: string, runtimePath: string): void {
  const generated = readFileSync(generatedPath, "utf8");
  const runtime = readFileSync(runtimePath, "utf8");
  if (JSON.stringify(JSON.parse(generated)) !== JSON.stringify(JSON.parse(runtime))) throw new Error("Runtime worker registry mirror does not match generated registry");
}

export function assertRegisteredWorkers(payload: JsonObject): void {
  const content = mcpContent(payload);
  const workers = workersFromPayload(content);
  const expectedWorkers = expectedWorkersForPayload(workers);
  if (content.count !== expectedWorkers.size) throw new Error("Registered worker count mismatch");
  const registrySource = content.registry_source;
  const presenceSource = content.presence_source;
  if (!registrySource || typeof registrySource !== "object" || (registrySource as JsonObject).status !== "loaded") throw new Error("Registry source is not loaded");
  if (!presenceSource || typeof presenceSource !== "object" || (presenceSource as JsonObject).status !== "loaded") throw new Error("Presence source is not loaded");
  if (typeof (presenceSource as JsonObject).live_count !== "number") throw new Error("Presence source missing live_count");
  const agentIds = new Set(workers.map((worker) => worker.agent_id).filter((value): value is string => typeof value === "string"));
  for (const expected of expectedWorkers) {
    if (!agentIds.has(expected)) throw new Error(`Missing registered worker: ${expected}`);
  }
}

function expectedWorkersForPayload(workers: readonly JsonObject[]): Set<string> {
  const expected = new Set(EXPECTED_WORKERS);
  for (const worker of workers) {
    if (
      worker.model_alias === "lifecycle_operator" &&
      typeof worker.agent_id === "string" &&
      worker.agent_id.trim()
    ) {
      expected.add(worker.agent_id);
    }
  }
  return expected;
}

export function liveWorkerCount(payload: JsonObject): number {
  const count = mcpContent(payload).count;
  if (typeof count !== "number") throw new Error("Live worker payload missing count");
  return count;
}

export function hasLiveWorker(payload: JsonObject, agentId: string): boolean {
  return workersFromPayload(mcpContent(payload)).some((worker) => worker.agent_id === agentId && worker.live === true);
}

export function assertLiveWorker(payload: JsonObject): void {
  const content = mcpContent(payload);
  if (typeof content.count !== "number" || content.count < 1) throw new Error("Expected at least one live worker");
  const presenceSource = content.presence_source;
  if (!presenceSource || typeof presenceSource !== "object" || (presenceSource as JsonObject).contract !== "launcher_session_heartbeat_v1") throw new Error("Unexpected presence contract");
  const expected = expectedLiveWorker();
  const worker = workersFromPayload(content).find((entry) => entry.agent_id === expected.agentId);
  if (!worker) throw new Error(`Expected ${expected.agentId} to be live`);
  if (worker.agent_id !== expected.agentId) throw new Error("Unexpected live worker agent_id");
  if (worker.live !== true || worker.registered !== true || worker.launcher !== expected.launcherCli) throw new Error("Unexpected live worker state");
}
