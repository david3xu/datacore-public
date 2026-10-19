import { readFileSync } from "node:fs";

import { asJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";

function parseJsonObject(text: string): JsonObject {
  return asJsonObject(JSON.parse(text), "Input JSON must be an object.");
}

export function readJsonObject(path?: string): JsonObject {
  if (!path) {
    return {};
  }
  return parseJsonObject(readFileSync(path, "utf8"));
}

export async function readStdinJson(): Promise<JsonObject> {
  if (process.stdin.isTTY) {
    return {};
  }
  const text = await new Response(Bun.stdin.stream()).text();
  if (!text.trim()) {
    return {};
  }
  return parseJsonObject(text);
}
