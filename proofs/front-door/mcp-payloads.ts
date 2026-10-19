import type { JsonObject } from "./common";
import { parseJson } from "./common";

export function mcpInitializePayload(): JsonObject {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "datacore-front-door-proof", version: "1.0.0" },
    },
  };
}

export function mcpToolsListPayload(): JsonObject {
  return { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };
}

export function mcpToolCallPayload(id: string, toolName: string, args: string): JsonObject {
  return {
    jsonrpc: "2.0",
    id: Number.parseInt(id, 10),
    method: "tools/call",
    params: { name: toolName, arguments: parseJson(args) },
  };
}
