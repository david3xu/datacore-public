// Validate common object, array, and string fields in Notion responses.
import { isJsonObject } from "@datacore/runtime-contracts/json";

import type { JsonObject } from "../json.ts";

export function recordField(record: JsonObject, field: string): Record<string, JsonObject> {
  const value = record[field];
  if (!isJsonObject(value)) throw new Error(`Expected object field "${field}".`);
  const result: Record<string, JsonObject> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!isJsonObject(item)) throw new Error(`Expected object item for "${field}.${key}".`);
    result[key] = item;
  }
  return result;
}

export function arrayField(record: JsonObject, field: string): unknown[] {
  const value = record[field];
  if (!Array.isArray(value)) throw new Error(`Expected array field "${field}".`);
  return value;
}

export function stringField(record: JsonObject, field: string): string {
  const value = record[field];
  if (typeof value !== "string") throw new Error(`Expected string field "${field}".`);
  return value;
}
