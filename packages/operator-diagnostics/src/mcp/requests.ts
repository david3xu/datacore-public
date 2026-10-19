// Builds shared Runtime MCP JSON-RPC request envelopes.
import {
  RUNTIME_MCP_JSON_RPC_VERSION,
  RUNTIME_MCP_METHOD_INITIALIZE,
  RUNTIME_MCP_METHOD_TOOLS_LIST,
  RUNTIME_MCP_PROTOCOL_VERSION,
} from "@datacore/runtime-contracts/runtime-mcp";
import { fetchOperatorHttpJson } from "../http/requests.ts";

const DEFAULT_MCP_HTTP_TIMEOUT_MS = 5_000;
export const MCP_INITIALIZE_REQUEST_ID = 1;

export function postMcpJson(
  url: string,
  token: string,
  payload: unknown,
  options: { readonly fetchImpl?: typeof fetch; readonly timeoutMs?: number } = {},
): Promise<Response> {
  return fetchOperatorHttpJson(url, {
    fetchImpl: options.fetchImpl,
    method: "POST",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token}`,
    },
    payload,
    timeoutMs: options.timeoutMs ?? DEFAULT_MCP_HTTP_TIMEOUT_MS,
  });
}

export function buildInitializeRequest(clientInfo: { readonly name: string; readonly version: string }) {
  return {
    jsonrpc: RUNTIME_MCP_JSON_RPC_VERSION,
    id: MCP_INITIALIZE_REQUEST_ID,
    method: RUNTIME_MCP_METHOD_INITIALIZE,
    params: {
      protocolVersion: RUNTIME_MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo,
    },
  } as const;
}

export function buildToolsListRequest<RequestId extends number>(id: RequestId) {
  return {
    jsonrpc: RUNTIME_MCP_JSON_RPC_VERSION,
    id,
    method: RUNTIME_MCP_METHOD_TOOLS_LIST,
  } as const;
}
