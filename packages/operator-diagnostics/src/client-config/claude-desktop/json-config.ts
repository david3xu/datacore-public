import { existsSync } from "node:fs";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { readJsonObjectOrThrow, type JsonObject } from "../../json.ts";

export function readJsonObject(path: string): JsonObject {
  return readJsonObjectOrThrow(path, `Claude Desktop config must be a JSON object: ${path}`);
}

export function readExistingConfig(path: string, applyMode: boolean): JsonObject {
  if (!applyMode || !existsSync(path)) return {};
  return readJsonObject(path);
}

export function getServerMap(payload: JsonObject): JsonObject | undefined {
  const servers = payload.mcpServers;
  return isJsonObject(servers) ? servers : undefined;
}
