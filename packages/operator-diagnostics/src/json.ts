import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { arrayOrEmpty } from "@datacore/workspace-tooling/json";
import {
  asJsonObject,
  isJsonObject,
  type JsonObject,
} from "@datacore/runtime-contracts/json";
import { prettyJson } from "@datacore/workspace-tooling/json";

export type { JsonObject } from "@datacore/runtime-contracts/json";
export { arrayOrEmpty };

export function jsonObjectOrEmpty(value: unknown): JsonObject {
  return isJsonObject(value) ? value : {};
}

export function extractStringField(payload: unknown, field: string): string {
  const value = asJsonObject(payload, "Expected JSON object on stdin")[field];
  if (typeof value !== "string" || value.length === 0) throw new Error(`Missing string field: ${field}`);
  return value;
}

export function stableJson(value: unknown): string {
  return `${prettyJson(value)}\n`;
}

function parseJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function readJsonValue(path: string): unknown {
  if (!existsSync(path)) return undefined;
  try {
    return parseJsonFile(path);
  } catch {
    return undefined;
  }
}

export function readJsonObject(path: string): JsonObject | undefined {
  const payload = readJsonValue(path);
  return isJsonObject(payload) ? payload : undefined;
}

export function readJsonObjectOrThrow(path: string, errorMessage = `Expected JSON object: ${path}`): JsonObject {
  return asJsonObject(parseJsonFile(path), errorMessage);
}

export function writeJson(path: string, payload: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, stableJson(payload), "utf8");
}

export function writeJsonAndLog(path: string, payload: unknown): void {
  writeJson(path, payload);
  console.log(prettyJson(payload));
}

export function appendJsonl(path: string, payload: unknown, propertyList?: readonly string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const json = JSON.stringify(payload, propertyList ? [...propertyList] : undefined);
  writeFileSync(path, `${json}\n`, { encoding: "utf8", flag: "a" });
}
