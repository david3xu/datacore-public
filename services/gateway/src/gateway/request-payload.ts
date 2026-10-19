import { randomUUID } from "node:crypto";

import { isTaskPhase, type TaskPhase } from "@datacore/lifecycle-vocabulary";
import { GatewayHttpError } from "./errors.js";
import { isPlainJsonObject } from "@datacore/runtime-client/gateway-contracts";
import type { NormalizedGatewayRequest } from "../provider/contract.js";

export interface GatewayRequestPayload {
  readonly context?: {
    readonly phase?: TaskPhase;
    readonly taskId?: string;
  };
  readonly input: string;
  readonly model: string;
  readonly project?: string;
  readonly provider: string;
  readonly requestId: string;
}

function readRequiredString(
  payload: Record<string, unknown>,
  field: "input" | "model" | "provider",
): string {
  const value = payload[field];
  if (typeof value !== "string" || !value.trim()) {
    throw new GatewayHttpError(
      422,
      "invalid_request",
      `"${field}" must be a non-empty string.`,
      { field },
    );
  }
  return field === "input" ? value : value.trim();
}

function readOptionalString(
  payload: Record<string, unknown>,
  field: "project" | "request_id",
): string | undefined {
  const value = payload[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || !value.trim()) {
    throw new GatewayHttpError(
      422,
      "invalid_request",
      `"${field}" must be a non-empty string when present.`,
      { field },
    );
  }
  return value.trim();
}

function readOptionalContext(payload: Record<string, unknown>): {
  readonly phase?: TaskPhase;
  readonly taskId?: string;
} | undefined {
  const value = payload.context;
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainJsonObject(value)) {
    throw new GatewayHttpError(
      422,
      "invalid_request",
      '"context" must be a JSON object when present.',
      { field: "context" },
    );
  }

  let phase: TaskPhase | undefined;
  if (value.phase !== undefined) {
    if (typeof value.phase !== "string" || value.phase.trim().length === 0) {
      throw new GatewayHttpError(
        422,
        "invalid_request",
        '"context.phase" must be a non-empty string when present.',
        { field: "context.phase" },
      );
    }

    const normalizedPhase = value.phase.trim();
    if (!isTaskPhase(normalizedPhase)) {
      throw new GatewayHttpError(
        422,
        "invalid_request",
        '"context.phase" must be one of research, design, decision, implementation, review, rework, close.',
        { field: "context.phase" },
      );
    }

    phase = normalizedPhase;
  }

  const readTaskId = (field: "taskId" | "task_id"): string | undefined => {
    const raw = value[field];
    if (raw === undefined) {
      return undefined;
    }
    if (typeof raw !== "string" || raw.trim().length === 0) {
      throw new GatewayHttpError(
        422,
        "invalid_request",
        `"context.${field}" must be a non-empty string when present.`,
        { field: `context.${field}` },
      );
    }
    return raw.trim();
  };

  const camelTaskId = readTaskId("taskId");
  const snakeTaskId = readTaskId("task_id");
  if (camelTaskId && snakeTaskId && camelTaskId !== snakeTaskId) {
    throw new GatewayHttpError(
      422,
      "invalid_request",
      '"context.taskId" and "context.task_id" must match when both are present.',
      { field: "context.taskId" },
    );
  }
  const taskId = camelTaskId ?? snakeTaskId;

  return phase || taskId
    ? {
        ...(phase ? { phase } : {}),
        ...(taskId ? { taskId } : {}),
      }
    : undefined;
}

export function normalizePayload(payload: unknown): GatewayRequestPayload {
  if (!isPlainJsonObject(payload)) {
    throw new GatewayHttpError(
      422,
      "invalid_request",
      "Gateway request body must be a JSON object.",
    );
  }

  return {
    context: readOptionalContext(payload),
    input: readRequiredString(payload, "input"),
    model: readRequiredString(payload, "model"),
    project: readOptionalString(payload, "project"),
    provider: readRequiredString(payload, "provider"),
    requestId: readOptionalString(payload, "request_id") ?? randomUUID(),
  };
}

export function normalizeGatewayRequest(
  payload: GatewayRequestPayload,
): NormalizedGatewayRequest {
  return {
    input: payload.input,
    model: payload.model,
    provider: payload.provider,
    requestId: payload.requestId,
  };
}
