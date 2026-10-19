import { errorMessage } from "@datacore/workspace-tooling/error-message";
import {
  RUNTIME_MCP_METHOD_INITIALIZE,
  RUNTIME_MCP_METHOD_TOOLS_CALL,
  RUNTIME_MCP_METHOD_TOOLS_LIST,
  RUNTIME_MCP_NOTIFICATION_INITIALIZED,
  RUNTIME_MCP_PROTOCOL_VERSION,
} from "@datacore/runtime-contracts/runtime-mcp";
import { PermanentError, isDatacoreError } from "../../platform/errors/index.js";
import { readJsonObject } from "../../platform/http/index.js";
import { log } from "../../platform/logging/index.js";
import {
  MCP_TOOL_BUNDLE_HEADER,
  mcpToolContractsForBundles,
  readMcpToolBundlesHeader,
  resolveMcpToolBundlesForIdentity,
} from "../../platform/contracts/mcp-tools.js";
import {
  RUNTIME_VERSION,
  SERVICE_NAME,
} from "../../platform/contracts/runtime-identity.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import { dispatchToolCall } from "./dispatch-tool-call.js";
import {
  JSON_RPC_VERSION,
  createToolErrorResult,
  jsonRpcError,
  jsonRpcSuccess,
  parseJsonRpcRequest,
  parseToolCallParams,
  type JsonRpcRequest,
} from "./mcp-helpers.js";
import { handleMcpStreamRequest } from "./stream-response.js";
import type { McpHandlerDependencies } from "./tool-types.js";

export { handleMcpStreamRequest };

const SERVER_INFO = {
  name: SERVICE_NAME,
  version: RUNTIME_VERSION,
} as const;

export async function handleMcpRequest(
  request: Request,
  dependencies: McpHandlerDependencies,
  identity?: AuthenticatedRequestIdentity,
): Promise<Response> {
  let rpcRequest: JsonRpcRequest;

  try {
    const payload = await readJsonObject(request);
    rpcRequest = parseJsonRpcRequest(payload);
  } catch (error) {
    if (isDatacoreError(error)) {
      return jsonRpcError(null, -32600, error.message, error.detail);
    }

    return jsonRpcError(null, -32600, "Invalid JSON-RPC request.");
  }

  if (rpcRequest.id === undefined) {
    if (rpcRequest.method === RUNTIME_MCP_NOTIFICATION_INITIALIZED) {
      return new Response(null, { status: 202 });
    }

    return new Response(null, { status: 202 });
  }

  try {
    const requestedToolBundles = readMcpToolBundlesHeader(request.headers.get(MCP_TOOL_BUNDLE_HEADER));
    const toolBundles = resolveMcpToolBundlesForIdentity({
      identity,
      requestedBundles: requestedToolBundles,
    });

    switch (rpcRequest.method) {
      case RUNTIME_MCP_METHOD_INITIALIZE:
        return jsonRpcSuccess(rpcRequest.id, {
          capabilities: {
            tools: {
              listChanged: false,
            },
          },
          protocolVersion: RUNTIME_MCP_PROTOCOL_VERSION,
          serverInfo: SERVER_INFO,
        });
      case "ping":
        return jsonRpcSuccess(rpcRequest.id, {});
      case RUNTIME_MCP_METHOD_TOOLS_LIST:
        return jsonRpcSuccess(rpcRequest.id, {
          tools: mcpToolContractsForBundles(toolBundles).map((tool) => ({
            description: tool.description,
            inputSchema: tool.inputSchema,
            name: tool.name,
          })),
        });
      case RUNTIME_MCP_METHOD_TOOLS_CALL: {
        // Arguments are validated inside the try below, not before it. Invalid
        // arguments used to escape as a JSON-RPC protocol error (-32602), which
        // a client cannot show its model: callers saw only "the connector
        // returned an error", with no reason and no server-side log (dcp2,
        // 2026-09-24 -- e.g. a get_tasks call passing an undeclared
        // response_mode). MCP treats bad tool input as a tool error (isError)
        // precisely so the model can read the reason and correct the call.
        const rawName = (rpcRequest.params as { readonly name?: unknown } | undefined)?.name;
        const toolName = typeof rawName === "string" ? rawName.trim() : undefined;
        try {
          const params = parseToolCallParams(rpcRequest.params);
          if (!identity) {
            throw new PermanentError("Unauthorized.", 401);
          }
          const result = await dispatchToolCall(params, dependencies, identity, toolBundles);
          return jsonRpcSuccess(rpcRequest.id, result);
        } catch (error) {
          // A refused tool call is returned inside a successful JSON-RPC
          // response, so http_request_failed never saw it and the Runtime kept
          // no trace: codex-review@gpt-5.6-terra's first record_review_verdict
          // on dcp2 failed and nothing server-side said why (2026-09-24).
          // Log which tool, for whom, and which parameter -- not error.detail's
          // values, which can echo caller-supplied task content back.
          const status = isDatacoreError(error) ? error.status : 500;
          const parameter = isDatacoreError(error) && typeof error.detail?.parameter === "string"
            ? error.detail.parameter
            : undefined;
          log[status >= 500 ? "error" : "warn"]("mcp_tool_call_failed", {
            agent_id: identity?.authenticatedAgentId,
            error_class: isDatacoreError(error) ? error.errorClass : "unexpected_error",
            message: errorMessage(error),
            ...(parameter ? { parameter } : {}),
            status,
            tool: toolName,
          });
          return jsonRpcSuccess(rpcRequest.id, createToolErrorResult(error));
        }
      }
      default:
        return jsonRpcError(rpcRequest.id, -32601, "Method not found.", {
          method: rpcRequest.method,
        });
    }
  } catch (error) {
    if (isDatacoreError(error)) {
      return jsonRpcError(rpcRequest.id, -32602, error.message, error.detail);
    }

    return jsonRpcError(rpcRequest.id, -32603, "Internal MCP transport error.");
  }
}
