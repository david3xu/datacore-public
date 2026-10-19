import {
  MCP_TOOL_APPEND_GRAPH_EVENT,
  MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT,
  MCP_TOOL_REGISTER_PROJECT_GRAPH,
  RUNTIME_MCP_JSON_RPC_VERSION,
  RUNTIME_MCP_METHOD_TOOLS_CALL,
  RUNTIME_MCP_PATH,
} from "@datacore/runtime-contracts/runtime-mcp";
import { asJsonObject, isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";

import { normalizeRuntimeUrl } from "../shared/runtime-url.ts";
import { requestJson } from "../shared/runtime-client.ts";
import type {
  GraphEventDraft,
  GraphRuntimeWriter,
  GraphWritebackReceipt,
} from "./runtime-writeback.ts";

export const DEFAULT_GRAPH_RUNTIME_TIMEOUT_SECONDS = 10;

export interface RuntimeGraphClientOptions {
  readonly runtimeUrl: string;
  readonly token?: string;
  readonly timeoutSeconds?: number;
}

export interface RegisterProjectGraphInput {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly project?: string;
  readonly source: string;
}

export interface GraphAppendReceipt {
  readonly event: GraphWritebackReceipt["event"];
}

interface GraphToolArguments {
  readonly content: string;
  readonly context?: object;
  readonly project?: string;
  readonly source: string;
  readonly type?: string;
}

function runtimeMcpUrl(runtimeUrl: string): string {
  return `${normalizeRuntimeUrl(runtimeUrl)}${RUNTIME_MCP_PATH}`;
}

function graphDraftArguments(input: GraphEventDraft): GraphToolArguments {
  return {
    content: input.content,
    context: input.context,
    project: input.project,
    source: input.source,
    type: input.type,
  };
}

function readEvent(payload: JsonObject, parameter: string): GraphWritebackReceipt["event"] {
  const event = asJsonObject(payload.event, parameter);
  return {
    content: String(event.content),
    context: isJsonObject(event.context) ? event.context : undefined,
    event_id: String(event.event_id),
    project: String(event.project),
    source: String(event.source),
    timestamp: String(event.timestamp),
    type: String(event.type),
  };
}

function readStructuredContent(result: JsonObject, toolName: string): JsonObject {
  const structuredContent = result.structuredContent;
  if (isJsonObject(structuredContent)) {
    return structuredContent;
  }

  const content = result.content;
  if (Array.isArray(content)) {
    const first = content[0];
    if (isJsonObject(first) && typeof first.text === "string") {
      return asJsonObject(
        JSON.parse(first.text),
        `Runtime MCP tool ${toolName} returned non-object JSON content.`,
      );
    }
  }

  throw new Error(`Runtime MCP tool ${toolName} did not return structured content.`);
}

async function callGraphTool(
  options: RuntimeGraphClientOptions,
  toolName: string,
  args: GraphToolArguments,
): Promise<JsonObject> {
  const payload = await requestJson(
    "POST",
    runtimeMcpUrl(options.runtimeUrl),
    options.token,
    {
      id: 1,
      jsonrpc: RUNTIME_MCP_JSON_RPC_VERSION,
      method: RUNTIME_MCP_METHOD_TOOLS_CALL,
      params: {
        arguments: args,
        name: toolName,
      },
    },
    options.timeoutSeconds ?? DEFAULT_GRAPH_RUNTIME_TIMEOUT_SECONDS,
  );
  const result = asJsonObject(payload.result, `Runtime MCP tool ${toolName} did not return a result object.`);
  const structured = readStructuredContent(result, toolName);

  if (result.isError === true) {
    const error = asJsonObject(structured.error, `Runtime MCP tool ${toolName} returned a malformed error payload.`);
    const message = readOptionalString(error.message)
      ?? `Runtime MCP tool ${toolName} failed.`;
    throw new Error(message);
  }

  return structured;
}

export async function registerProjectGraphWithRuntime(
  options: RuntimeGraphClientOptions,
  input: RegisterProjectGraphInput,
): Promise<GraphAppendReceipt> {
  const payload = await callGraphTool(options, MCP_TOOL_REGISTER_PROJECT_GRAPH, {
    content: input.content,
    context: input.context,
    project: input.project,
    source: input.source,
  });
  return {
    event: readEvent(payload, "register_project_graph event"),
  };
}

export async function appendGraphEventWithRuntime(
  options: RuntimeGraphClientOptions,
  input: GraphEventDraft,
): Promise<GraphAppendReceipt> {
  const payload = await callGraphTool(options, MCP_TOOL_APPEND_GRAPH_EVENT, graphDraftArguments(input));
  return {
    event: readEvent(payload, "append_graph_event event"),
  };
}

export async function appendGraphEventIdempotentlyWithRuntime(
  options: RuntimeGraphClientOptions,
  input: GraphEventDraft,
): Promise<GraphWritebackReceipt> {
  const payload = await callGraphTool(options, MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT, graphDraftArguments(input));
  return {
    event: readEvent(payload, "append_graph_event_idempotent event"),
    graph_identity_key: String(payload.graph_identity_key),
    inserted: Boolean(payload.inserted),
  };
}

export function createRuntimeGraphWriter(options: RuntimeGraphClientOptions): GraphRuntimeWriter {
  return {
    appendGraphEventIdempotently(input: GraphEventDraft): Promise<GraphWritebackReceipt> {
      return appendGraphEventIdempotentlyWithRuntime(options, input);
    },
  };
}
