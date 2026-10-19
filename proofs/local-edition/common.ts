import { readFileSync } from "node:fs";
import { workerRegistryPayload } from "../../packages/operator-diagnostics/src/local-environment/workers.ts";
import { WORKER_REGISTRY_PROFILES } from "../../packages/operator-diagnostics/src/local-environment/constants.ts";
import { asJsonObject, isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";
import { parseArgs, readStdin, requireValue } from "../shared/cli.ts";

export type { JsonObject } from "@datacore/runtime-contracts/json";

const expectedWorkerPayload = workerRegistryPayload(WORKER_REGISTRY_PROFILES.aiTeam) as {
  readonly workers: Array<{ readonly agent_id: string }>;
};

export const EXPECTED_WORKERS = new Set(
  expectedWorkerPayload.workers.map((worker) => worker.agent_id),
);

export { parseArgs, readStdin, requireValue };

export function parseJsonObject(text: string): JsonObject {
  return asJsonObject(JSON.parse(text), "Expected JSON object");
}

export function readJsonObject(path: string): JsonObject {
  return parseJsonObject(readFileSync(path, "utf8"));
}

export function mcpContent(payload: JsonObject): JsonObject {
  const result = asJsonObject(payload.result, "MCP payload missing result object");
  return asJsonObject(result.structuredContent, "MCP payload missing structuredContent");
}

export function workersFromPayload(payload: JsonObject): JsonObject[] {
  const workers = payload.workers;
  if (!Array.isArray(workers)) throw new Error("Worker payload missing workers array");
  return workers.filter(isJsonObject);
}
