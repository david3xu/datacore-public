// Shared service config readers, HTTP URL parsing, and Runtime TLS validation.
import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import { readPositiveInteger } from "@datacore/lifecycle-vocabulary";
import { ConfigurationError } from "./errors.ts";

export function readRequiredConfigString(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new ConfigurationError(`${key} is required.`);
  }
  return value;
}

export function readOptionalPositiveInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  defaultValue: number,
): number {
  const raw = env[key]?.trim();
  if (!raw) {
    return defaultValue;
  }

  return parsePositiveInteger(raw, key);
}

export function readRequiredPositiveInteger(env: NodeJS.ProcessEnv, key: string): number {
  const raw = env[key]?.trim();
  if (!raw) {
    throw new ConfigurationError(`${key} is required.`);
  }
  return parsePositiveInteger(raw, key);
}

export function parsePositiveInteger(raw: string, key: string): number {
  const parsed = readPositiveInteger(raw);
  if (parsed === undefined) {
    throw new ConfigurationError(`${key} must be a positive integer.`);
  }
  return parsed;
}

export function parseAbsoluteHttpUrl(value: string, key: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigurationError(`${key} must be a valid absolute URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ConfigurationError(`${key} must use http or https.`);
  }
  return parsed.toString().replace(/\/+$/, "");
}

export function parseRuntimeUrl(value: string): string {
  return parseAbsoluteHttpUrl(value, "DATACORE_RUNTIME_URL");
}

export function normalizeOptionalRuntimeCaCertPath(
  runtimeUrl: string,
  value: string | undefined,
): string | undefined {
  if (!value) {
    return undefined;
  }

  const parsedUrl = new URL(runtimeUrl);
  if (parsedUrl.protocol !== "https:") {
    throw new ConfigurationError(
      "DATACORE_RUNTIME_CA_CERT_PATH requires DATACORE_RUNTIME_URL to use https.",
    );
  }

  const resolvedPath = resolvePath(value);
  try {
    const content = readFileSync(resolvedPath, "utf8");
    if (!content.trim()) {
      throw new Error("empty file");
    }
  } catch {
    throw new ConfigurationError(
      "DATACORE_RUNTIME_CA_CERT_PATH must point to a readable non-empty CA certificate file.",
    );
  }

  return resolvedPath;
}
