import type { JsonObject } from "@datacore/runtime-contracts/json";

import { ensureAllowed } from "./memory-vocabulary.ts";

export function booleanFlagValue(value: string | undefined): boolean {
  return value !== "false";
}

export function parseFlagArgs(argv: readonly string[], options: {
  booleans?: readonly string[];
  repeatable?: readonly string[];
  allowed?: Record<string, ReadonlySet<string>>;
} = {}): JsonObject {
  const booleans = new Set(options.booleans || []);
  const repeatable = new Set(options.repeatable || []);
  const result: JsonObject = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const withoutPrefix = token.slice(2);
    const equalsIndex = withoutPrefix.indexOf("=");
    const rawName = equalsIndex >= 0 ? withoutPrefix.slice(0, equalsIndex) : withoutPrefix;
    const name = rawName.replaceAll("-", "_");
    let value: string | boolean;
    if (booleans.has(name)) {
      value = booleanFlagValue(equalsIndex >= 0 ? withoutPrefix.slice(equalsIndex + 1) : undefined);
    } else if (equalsIndex >= 0) {
      value = withoutPrefix.slice(equalsIndex + 1);
    } else {
      index += 1;
      if (index >= argv.length) {
        throw new Error(`--${rawName} requires a value`);
      }
      value = argv[index];
    }
    const allowed = options.allowed?.[name];
    if (allowed && typeof value === "string") {
      ensureAllowed(name, value, allowed);
    }
    if (repeatable.has(name)) {
      const current = result[name];
      const existing = Array.isArray(current) ? current : [];
      existing.push(String(value));
      result[name] = existing;
    } else {
      result[name] = value;
    }
  }
  return result;
}
