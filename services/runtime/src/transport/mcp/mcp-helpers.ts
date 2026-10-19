import { ConfigurationError, PermanentError, isDatacoreError } from "../../platform/errors/index.js";
import { RUNTIME_MCP_JSON_RPC_VERSION } from "@datacore/runtime-contracts/runtime-mcp";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import {
  normalizeTopLevelStrings,
  readJsonObjectValue as readObject,
  readRequiredStringField as readRequiredString,
  readOptionalStringArrayField as readOptionalStringArray,
  readOptionalStringField as readOptionalString,
} from "../../platform/http/index.js";
import { assertValidMcpToolArguments } from "../../platform/contracts/mcp-tools.js";
import type { WorkerStateFilter } from "../../features/workers/service.js";
import type { ToolCallParams } from "./tool-types.js";

export const JSON_RPC_VERSION = RUNTIME_MCP_JSON_RPC_VERSION;

export {
  readObject,
  readOptionalString,
  readOptionalStringArray,
  readRequiredString,
};

type JsonRpcId = number | string | null;

export interface JsonRpcRequest {
  readonly id?: JsonRpcId;
  readonly jsonrpc: string;
  readonly method: string;
  readonly params?: unknown;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
  });
}

export function jsonRpcSuccess(id: JsonRpcId, result: unknown): Response {
  return jsonResponse({
    id,
    jsonrpc: JSON_RPC_VERSION,
    result,
  });
}

export function jsonRpcError(
  id: JsonRpcId | undefined,
  code: number,
  message: string,
  data?: Record<string, unknown>,
): Response {
  return jsonResponse({
    error: {
      code,
      data,
      message,
    },
    id: id ?? null,
    jsonrpc: JSON_RPC_VERSION,
  });
}

export function createToolResult(payload: unknown): Record<string, unknown> {
  return {
    content: [
      {
        text: JSON.stringify(payload),
        type: "text",
      },
    ],
    structuredContent: payload,
  };
}

export function createToolErrorResult(error: unknown): Record<string, unknown> {
  if (isDatacoreError(error)) {
    const remediation = isPlainObject(error.detail?.remediation)
      ? error.detail.remediation
      : undefined;
    const payload = {
      error: {
        class: error.errorClass,
        detail: error.detail,
        message: error.message,
        ...(remediation ? { remediation } : {}),
      },
    };

    return {
      ...createToolResult(payload),
      isError: true,
    };
  }

  const fallbackPayload = {
    error: {
      class: "transient_error",
      message: "Unexpected MCP tool failure.",
    },
  };

  return {
    ...createToolResult(fallbackPayload),
    isError: true,
  };
}

export function readOptionalInteger(
  payload: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = payload[key];
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new ConfigurationError(`"${key}" must be an integer when present.`, 422, {
      parameter: key,
      value,
    });
  }

  return value;
}

export function readOptionalPlanningLedgerStatus(
  payload: Record<string, unknown>,
): "open" | "closed" | "abandoned" | undefined {
  const value = readOptionalString(payload, "ledger_status");
  if (!value) {
    return undefined;
  }

  if (value !== "open" && value !== "closed" && value !== "abandoned") {
    throw new ConfigurationError(
      '"ledger_status" must be one of: open, closed, abandoned.',
      422,
      { parameter: "ledger_status", value },
    );
  }

  return value;
}

export function readOptionalWorkerStateFilter(
  payload: Record<string, unknown>,
): WorkerStateFilter | undefined {
  const value = readOptionalString(payload, "state");
  if (!value) {
    return undefined;
  }

  return value as WorkerStateFilter;
}

export function readOptionalContext(
  payload: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const value = payload.context;
  if (value === undefined) {
    return undefined;
  }

  return readObject(value, "context");
}

export function readOptionalExtraContext(
  payload: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const value = payload.extra_context;
  if (value === undefined) {
    return undefined;
  }

  return readObject(value, "extra_context");
}

export function parseJsonRpcRequest(payload: Record<string, unknown>): JsonRpcRequest {
  const jsonrpc = payload.jsonrpc;
  const method = payload.method;
  const id = payload.id;

  if (jsonrpc !== JSON_RPC_VERSION) {
    throw new PermanentError('MCP requests must include jsonrpc "2.0".', 400, {
      jsonrpc,
    });
  }

  if (typeof method !== "string" || !method.trim()) {
    throw new PermanentError('"method" must be a non-empty string.', 400, {
      method,
    });
  }

  if (
    id !== undefined &&
    id !== null &&
    typeof id !== "string" &&
    typeof id !== "number"
  ) {
    throw new PermanentError('"id" must be a string, number, or null.', 400, {
      id,
    });
  }

  return {
    id: id as JsonRpcId | undefined,
    jsonrpc,
    method: method.trim(),
    params: payload.params,
  };
}

export function parseToolCallParams(params: unknown): ToolCallParams {
  const payload = readObject(params, "params");
  const rawName = payload.name;
  if (typeof rawName !== "string" || !rawName.trim()) {
    throw new ConfigurationError('"name" is required.', 422, {
      parameter: "name",
      value: rawName,
    });
  }

  const name = rawName.trim();
  const rawArguments = payload.arguments;
  const argumentsValue =
    rawArguments === undefined
      ? {}
      : normalizeTopLevelStrings(readObject(rawArguments, "arguments"));

  assertValidMcpToolArguments(name, argumentsValue);

  return {
    arguments: argumentsValue,
    name,
  };
}
