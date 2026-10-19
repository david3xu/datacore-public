import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { asJsonObject, isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";
import {
  parseArgs as parseCliArgs,
  readStdin as readStdinText,
  requireValue,
} from "../shared/cli.ts";

export type { JsonObject } from "@datacore/runtime-contracts/json";
export type CliArgs = Record<string, string>;
export { requireValue };

export const reviewerIsolationReason = "Review phase cannot target the same assignee as the reviewed task";

export function fail(message: string): never {
  throw new Error(message);
}


export function parseArgs(argv: readonly string[]): CliArgs {
  return parseCliArgs(argv, { stripPrefix: true });
}

export function required(values: CliArgs, key: string): string {
  const value = values[key];
  if (value === undefined || value.length === 0) throw new Error(`--${key} is required`);
  return value;
}

export function optional(values: CliArgs, key: string): string | undefined {
  const value = values[key];
  return value === undefined || value.length === 0 ? undefined : value;
}

export function parseJson(text: string): JsonObject {
  return asJsonObject(JSON.parse(text), "Expected JSON object");
}

export function readJson(path: string): JsonObject {
  return parseJson(readFileSync(path, "utf8"));
}

export function writeJson(path: string, payload: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export async function readStdin(): Promise<string> {
  return await readStdinText();
}

export async function parseStdinJson(): Promise<JsonObject> {
  return parseJson(await readStdin());
}

export function jsonObject(value: unknown, message = "Expected JSON object"): JsonObject {
  return asJsonObject(value, message);
}

export function jsonObjectOrEmpty(value: unknown): JsonObject {
  return isJsonObject(value) ? value : {};
}

export function objectArray(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isJsonObject) : [];
}

export function contextOf(event: JsonObject): JsonObject {
  return jsonObjectOrEmpty(event.context);
}

export function matchingEvents(events: JsonObject[], taskId: string): JsonObject[] {
  return events.filter((event) => contextOf(event).task_id === taskId || contextOf(event).work_id === taskId);
}

export function categorySet(lifecycle: JsonObject): Set<unknown> {
  return new Set(objectArray(lifecycle.blockers).map((blocker) => blocker.category));
}

export function resultContent(payload: JsonObject): JsonObject {
  const result = jsonObject(payload.result, "Missing result object");
  return jsonObject(result.structuredContent, "Missing structuredContent");
}

export function environmentValue(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}
