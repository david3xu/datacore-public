import { resolve } from "node:path";

import { expandHomePath as expandHome } from "@datacore/workspace-tooling/paths";
import { appendJsonl } from "../../json.ts";
import type { LogLegacyFallbackOptions } from "./parse-options";

function normalizeOccurredAt(raw: string | undefined, now = new Date()): string {
  if (!raw?.trim()) return now.toISOString();
  const date = new Date(raw.trim());
  if (Number.isNaN(date.getTime())) throw new Error("Fallback occurred_at must be an ISO-8601 timestamp.");
  return date.toISOString();
}

export function appendFallbackRecord(options: LogLegacyFallbackOptions): string {
  const source = options.source.trim();
  const detail = options.detail.trim();
  if (!source) throw new Error("Fallback source must not be empty.");
  if (!detail) throw new Error("Fallback detail must not be empty.");

  const logPath = resolve(expandHome(options.fallbackLog));
  const record = {
    detail,
    occurred_at: normalizeOccurredAt(options.occurredAt, options.now),
    source,
  };
  appendJsonl(logPath, record);
  return logPath;
}
