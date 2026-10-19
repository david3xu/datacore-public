import { existsSync } from "node:fs";
import { join } from "node:path";
import { arrayOrEmpty, readJsonObject, type JsonObject } from "../json.ts";

interface CutoverSummaryPaths {
  readonly clientReaudit: string;
  readonly auditBundle: string;
}

export function cutoverSummaryPaths(platformRoot: string): CutoverSummaryPaths {
  return {
    clientReaudit: join(platformRoot, ".tmp", "ready1-client-reaudit", "summary.json"),
    auditBundle: join(platformRoot, ".tmp", "cutover-audit-bundle", "summary.json"),
  };
}

export function summarizeCutover(path: string): JsonObject {
  if (!existsSync(path)) return { exists: false, path };
  const payload = readJsonObject(path);
  if (!payload) return { exists: true, path, parse_error: "failed to parse JSON object" };
  return {
    exists: true,
    path,
    status: payload.status,
    expected_url: payload.expected_url,
    ready_clients: arrayOrEmpty(payload.ready_clients),
    blocked_clients: arrayOrEmpty(payload.blocked_clients),
    missing_clients: arrayOrEmpty(payload.missing_clients),
    generated_at: payload.generated_at,
  };
}

export function summarizeCurrentCutover(platformRoot: string): JsonObject {
  const { clientReaudit, auditBundle } = cutoverSummaryPaths(platformRoot);
  for (const path of [clientReaudit, auditBundle]) {
    const summary = summarizeCutover(path);
    if (summary.exists) return summary;
  }
  return summarizeCutover(clientReaudit);
}
