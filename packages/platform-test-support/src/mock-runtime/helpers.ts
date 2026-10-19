import { readOptionalString, type TaskStatus } from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-contracts/json";

export function readOptionalObject(
  value: unknown,
): Record<string, unknown> | undefined {
  return isJsonObject(value) ? value : undefined;
}

export async function readJsonObjectBody(
  request: Request,
): Promise<Record<string, unknown> | Response> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    return errorResponse(422, "Request body must be valid JSON.");
  }
  return readOptionalObject(value) ?? errorResponse(422, "Request body must be a JSON object.");
}

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    headers: {
      "content-type": "application/json",
    },
    status,
  });
}

export function errorResponse(status: number, message: string): Response {
  return jsonResponse({ error: message }, status);
}

export function readBearerToken(request: Request): string | undefined {
  const header = request.headers.get("authorization");
  if (!header) {
    return undefined;
  }
  const [scheme, token, ...rest] = header.split(" ");
  if (
    scheme?.toLowerCase() !== "bearer" ||
    !token ||
    rest.length > 0
  ) {
    return undefined;
  }
  return token;
}

export function readRequiredString(value: unknown, field: string): string {
  const normalized = readOptionalString(value);
  if (!normalized) {
    throw new Error(`"${field}" must be a non-empty string.`);
  }
  return normalized;
}

export function readOptionalInteger(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error("Expected a positive integer.");
  }
  return value;
}

export function readRequiredBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`"${field}" must be a boolean.`);
  }
  return value;
}

export function taskEventTypeForStatus(status: TaskStatus): string {
  switch (status) {
    case "completed":
      return "task_complete";
    case "blocked":
      return "task_block";
    case "failed":
      return "task_fail";
    default:
      return "task_update";
  }
}
