import { readFileSync } from "node:fs";

import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";

import { parseJsonConfigObject } from "../client-config.js";

export interface McpConfigFile {
  readonly mcpServers?: unknown;
}

export function normalizeToolList(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))].sort(
    (left, right) => left.localeCompare(right),
  );
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((entry): entry is string => typeof entry === "string");
}

export function readRequiredToolList(path: string): string[] {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

  if (Array.isArray(parsed)) {
    return normalizeToolList(toStringArray(parsed));
  }

  if (isPlainObject(parsed)) {
    const fromRequired = toStringArray(parsed.required_tools);
    if (fromRequired.length > 0) {
      return normalizeToolList(fromRequired);
    }

    const fromTools = toStringArray(parsed.tools);
    if (fromTools.length > 0) {
      return normalizeToolList(fromTools);
    }
  }

  return [];
}

export function readMcpConfigFile(path: string): McpConfigFile {
  return parseJsonConfigObject(readFileSync(path, "utf8"));
}
