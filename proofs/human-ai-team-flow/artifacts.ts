import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { JsonObject } from "./types";

export function resolvePath(path: string): string {
  const expanded = path === "~" ? process.env.HOME ?? path : path.startsWith("~/") ? `${process.env.HOME ?? "~"}${path.slice(1)}` : path;
  return resolve(expanded);
}

export function readJsonObject(path: string): JsonObject {
  if (!existsSync(path)) throw new Error(`JSON artifact does not exist: ${path}`);
  const payload = JSON.parse(readFileSync(path, "utf8"));
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`JSON artifact must be an object: ${path}`);
  }
  return payload as JsonObject;
}

export function stringField(payload: JsonObject, field: string): string {
  const value = payload[field];
  if (typeof value !== "string" || value.length === 0) throw new Error(`front-door proof summary is missing required field: ${field}`);
  return value;
}

export function resolveArtifact(repoRoot: string, value: string): string {
  const expanded = value === "~" ? process.env.HOME ?? value : value.startsWith("~/") ? `${process.env.HOME ?? "~"}${value.slice(1)}` : value;
  return resolve(isAbsolute(expanded) ? expanded : resolve(repoRoot, expanded));
}

export function readArtifact(frontSummary: JsonObject, repoRoot: string, field: string): JsonObject {
  const path = resolveArtifact(repoRoot, stringField(frontSummary, field));
  if (!existsSync(path)) throw new Error(`${field} does not exist: ${path}`);
  return readJsonObject(path);
}

export function jsonRpcStructuredContent(frontSummary: JsonObject, repoRoot: string, field: string): JsonObject {
  const payload = readArtifact(frontSummary, repoRoot, field);
  if ("error" in payload) throw new Error(`${field} returned JSON-RPC error: ${JSON.stringify(payload.error)}`);
  const result = payload.result;
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error(`${field} did not return a JSON-RPC result object`);
  const resultObject = result as JsonObject;
  if (resultObject.isError === true) throw new Error(`${field} returned MCP tool error: ${JSON.stringify(resultObject.structuredContent)}`);
  const structured = resultObject.structuredContent;
  if (!structured || typeof structured !== "object" || Array.isArray(structured)) throw new Error(`${field} did not return structuredContent`);
  return structured as JsonObject;
}
