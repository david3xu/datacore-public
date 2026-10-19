// Owns Local Edition worker registry and presence file operations.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { registryAiWorkerProfiles } from "@datacore/platform-contracts/ai-worker-catalog";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { readEnvFileWithOrderOrEmpty } from "@datacore/workspace-tooling/env-file";
import { arrayOrEmpty, prettyJson } from "@datacore/workspace-tooling/json";
import { DEFAULT_LOCAL_MCP_SERVER_NAME } from "./local-bundle-paths";
import { PRESENCE_CONTRACT } from "./local-runtime-state";

function readJsonObject(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  // Tolerate an existing-but-empty file the same way as a missing one.
  // A 0-byte azure-worker-registry.json from a previously-aborted install
  // otherwise trips JSON.parse with "Unexpected EOF" and blocks every
  // subsequent install before writeAzureWorkerRegistry gets a chance to
  // rewrite it.
  const text = readFileSync(path, "utf8").trim();
  if (!text) return {};
  const payload = JSON.parse(text) as unknown;
  return isJsonObject(payload) ? payload : {};
}

function azureValues(path: string): Record<string, string> {
  return readEnvFileWithOrderOrEmpty(path).values;
}

function currentWorkerTokens(registryPath: string): Record<string, string> {
  const payload = readJsonObject(registryPath);
  const workers = arrayOrEmpty(payload.workers);
  const existing: Record<string, string> = {};
  for (const worker of workers) {
    if (!isJsonObject(worker)) continue;
    const agentId = typeof worker.agent_id === "string" ? worker.agent_id.trim() : "";
    const token = typeof worker.token === "string" ? worker.token.trim() : "";
    if (agentId && token) existing[agentId] = token;
  }
  return existing;
}

export function writeAzureWorkerRegistry(registryPath: string, azureEnvPath: string): void {
  const existing = currentWorkerTokens(registryPath);
  const values = azureValues(azureEnvPath);
  const workers = registryAiWorkerProfiles().map((worker) => {
    // Runtime treats an empty phases array as "declares nothing, so supports
    // anything." Preserve catalog phases so eligibility stays enforced.
    return {
      cli: worker.cli,
      model_alias: worker.model_alias,
      agent_id: worker.agent_id,
      phases: [...worker.phases],
      token: existing[worker.agent_id] ?? "",
    };
  });
  const serverName = values.DATACORE_AZURE_MCP_SERVER_NAME?.trim() || DEFAULT_LOCAL_MCP_SERVER_NAME;
  writePrivateJson(registryPath, { server_name: serverName, workers });
}

export function missingWorkerTokenAgentIds(registryPath: string): string[] {
  const payload = readJsonObject(registryPath);
  const workers = arrayOrEmpty(payload.workers);
  return workers
    .filter(isJsonObject)
    .filter((worker) => !(typeof worker.token === "string" && worker.token.trim()))
    .map((worker) => String(worker.agent_id ?? ""))
    .filter(Boolean);
}

export function setWorkerToken(registryPath: string, agentId: string, token: string): void {
  const payload = readJsonObject(registryPath);
  const workers = [...arrayOrEmpty(payload.workers)] as Record<string, unknown>[];
  const worker = workers.find((entry) => entry.agent_id === agentId);
  if (!worker) throw new Error(`Missing worker ${agentId}.`);
  worker.token = token;
  writePrivateJson(registryPath, { ...payload, workers });
}

export function upsertLifecycleOperatorWorker(registryPath: string, agentId: string, token: string): void {
  const normalizedAgentId = agentId.trim();
  const normalizedToken = token.trim();
  if (!normalizedAgentId) throw new Error("Lifecycle operator worker agent_id is required.");
  if (!normalizedToken) throw new Error("Lifecycle operator worker token is required.");
  const payload = readJsonObject(registryPath);
  const workers = [...arrayOrEmpty(payload.workers)] as Record<string, unknown>[];
  const nextWorker = {
    agent_id: normalizedAgentId,
    cli: "claude-code",
    model_alias: "lifecycle_operator",
    phases: [],
    token: normalizedToken,
  };
  const index = workers.findIndex((entry) => entry.agent_id === normalizedAgentId);
  if (index >= 0) workers[index] = { ...workers[index], ...nextWorker };
  else workers.push(nextWorker);
  writePrivateJson(registryPath, { ...payload, workers });
}

function writePrivateJson(path: string, payload: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${prettyJson(payload)}\n`, "utf8");
  chmodSync(path, 0o600);
}

export function copyPrivateFile(sourcePath: string, targetPath: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  copyFileSync(sourcePath, targetPath);
  chmodSync(targetPath, 0o600);
}

export function ensureWorkerPresence(path: string): void {
  if (existsSync(path)) return;
  writePrivateJson(path, { contract: PRESENCE_CONTRACT, workers: [] });
}
