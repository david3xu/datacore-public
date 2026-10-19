import { MCP_TOOL_GET_WORKERS } from "@datacore/runtime-contracts/runtime-mcp";
import type { JsonObject } from "./common";
import { parseJsonObject } from "./common";
import { hasLiveWorker, liveWorkerCount } from "./worker-assertions";

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface McpToolCallOptions {
  readonly arguments: JsonObject;
  readonly id: number | string;
  readonly runtimeUrl: string;
  readonly token: string;
  readonly toolName: string;
}

export async function callMcpTool(
  options: McpToolCallOptions,
  fetchImpl: FetchLike = fetch,
): Promise<JsonObject> {
  const response = await fetchImpl(options.runtimeUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: options.id,
      method: "tools/call",
      params: {
        name: options.toolName,
        arguments: options.arguments,
      },
    }),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Runtime MCP tool call failed with HTTP ${response.status}: ${body}`);
  }
  return parseJsonObject(body);
}

export interface WaitForLiveWorkerOptions {
  readonly agentId?: string;
  readonly attempts: number;
  readonly intervalMs: number;
  readonly runtimeUrl: string;
  readonly token: string;
}

export interface WaitForLiveWorkerDependencies {
  readonly callTool?: (options: McpToolCallOptions) => Promise<JsonObject>;
  readonly sleep?: (ms: number) => Promise<void>;
}

export async function waitForLiveWorker(
  options: WaitForLiveWorkerOptions,
  dependencies: WaitForLiveWorkerDependencies = {},
): Promise<JsonObject> {
  const callTool = dependencies.callTool ?? ((toolOptions) => callMcpTool(toolOptions));
  const sleep = dependencies.sleep ?? ((ms) => Bun.sleep(ms));

  for (let attempt = 0; attempt < options.attempts; attempt += 1) {
    let payload: JsonObject | undefined;
    try {
      payload = await callTool({
        arguments: { state: "live" },
        id: 22,
        runtimeUrl: options.runtimeUrl,
        token: options.token,
        toolName: MCP_TOOL_GET_WORKERS,
      });
    } catch {
      // Runtime readiness can race worker-presence writes during the proof.
    }
    if (payload && (options.agentId ? hasLiveWorker(payload, options.agentId) : liveWorkerCount(payload) >= 1)) return payload;
    await sleep(options.intervalMs);
  }

  throw new Error("Timed out waiting for Local Edition live worker MCP readback");
}
