// Performs the Runtime MCP initialize request and projects its server version.
import {
  isRuntimeMcpJsonRpcMessage,
} from "@datacore/runtime-contracts/runtime-mcp";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import {
  buildInitializeRequest,
  MCP_INITIALIZE_REQUEST_ID,
  postMcpJson,
} from "./requests.ts";

interface McpInitializeResult {
  readonly version: string | null;
  readonly diagnostic: string | null;
}

function parseMcpInitializeVersion(body: unknown): string | null {
  if (!isRuntimeMcpJsonRpcMessage(body) || body.id !== MCP_INITIALIZE_REQUEST_ID) return null;
  const result = body.result;
  if (!isJsonObject(result)) return null;
  const serverInfo = result.serverInfo;
  if (!isJsonObject(serverInfo)) return null;
  const version = serverInfo.version;
  return typeof version === "string" && version.length > 0 ? version : null;
}

export async function fetchMcpInitializeVersion(runtimeMcpUrl: string, token: string): Promise<McpInitializeResult> {
  const response = await postMcpJson(
    runtimeMcpUrl,
    token,
    buildInitializeRequest({ name: "datacore-status", version: "0.0.0" }),
  );
  const bodyText = await response.text();
  if (response.status < 200 || response.status >= 300) {
    return {
      version: null,
      diagnostic: `${runtimeMcpUrl} initialize returned HTTP ${response.status}. Body (truncated): ${bodyText.slice(0, 400)}`,
    };
  }
  const parsed: unknown = JSON.parse(bodyText);
  const version = parseMcpInitializeVersion(parsed);
  return version
    ? { version, diagnostic: null }
    : { version: null, diagnostic: "MCP initialize response did not include result.serverInfo.version." };
}
