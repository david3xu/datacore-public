import { readFileSync } from "node:fs";

export function readJsonObject(path: string): Record<string, unknown> {
  const payload = JSON.parse(readFileSync(path, "utf8"));
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Expected JSON object in ${path}`);
  }
  return payload as Record<string, unknown>;
}
