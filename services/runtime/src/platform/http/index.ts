import { ConfigurationError, DatacoreError, isDatacoreError } from "../errors/index.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function errorResponse(error: DatacoreError): Response {
  return jsonResponse(
    {
      error: {
        class: error.errorClass,
        message: error.message,
        detail: error.detail,
      },
    },
    error.status,
  );
}

export function toErrorResponse(error: unknown): Response {
  if (isDatacoreError(error)) {
    return errorResponse(error);
  }

  if (error instanceof SyntaxError) {
    return errorResponse(
      new ConfigurationError("Request body must be valid JSON.", 400),
    );
  }

  return errorResponse(
    new DatacoreError("transient_error", "Unexpected runtime failure.", {
      status: 503,
    }),
  );
}

export function normalizeTopLevelStrings(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...payload };
  for (const [key, value] of Object.entries(normalized)) {
    if (typeof value === "string") normalized[key] = value.trim();
  }
  return normalized;
}

export async function readJsonObject(
  request: Request,
): Promise<Record<string, unknown>> {
  const rawBody = await request.text();

  if (!rawBody.trim()) {
    throw new ConfigurationError("Request body is required.", 400);
  }

  const parsedBody: unknown = JSON.parse(rawBody);
  if (!isPlainObject(parsedBody)) {
    throw new ConfigurationError(
      "Request body must be a JSON object.",
      400,
    );
  }

  return parsedBody;
}

export function readJsonObjectValue(
  value: unknown,
  parameter: string,
): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new ConfigurationError(`"${parameter}" must be a JSON object.`, 422, {
      parameter,
      value,
    });
  }
  return value;
}

export function readRequiredObjectField(
  payload: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  return readJsonObjectValue(payload[key], key);
}

export function readOptionalObjectField(
  payload: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const value = payload[key];
  return value === undefined ? undefined : readJsonObjectValue(value, key);
}

export function readRequiredStringField(
  payload: Record<string, unknown>,
  key: string,
): string {
  const value = payload[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigurationError(`"${key}" must be a non-empty string.`, 422, {
      parameter: key,
      value,
    });
  }
  return value.trim();
}

export function readOptionalStringField(
  payload: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = payload[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new ConfigurationError(`"${key}" must be a string when present.`, 422, {
      parameter: key,
      value,
    });
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function readOptionalStringArrayField(
  payload: Record<string, unknown>,
  key: string,
): readonly string[] | undefined {
  const value = payload[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new ConfigurationError(`"${key}" must be an array of strings when present.`, 422, {
      parameter: key,
      value,
    });
  }

  return value.map((entry) => {
    if (typeof entry !== "string" || !entry.trim()) {
      throw new ConfigurationError(`"${key}" entries must be non-empty strings.`, 422, {
        parameter: key,
        value: entry,
      });
    }
    return entry.trim();
  });
}
