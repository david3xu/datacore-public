import { GatewayHttpError } from "../gateway/errors.js";

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    headers: {
      "content-type": "application/json",
    },
    status,
  });
}

function sanitizeErrorDetails(
  details: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!details) {
    return undefined;
  }

  const sanitizedEntries = Object.entries(details).filter(([key]) => {
    return key !== "detail" && key !== "internal_detail" && key !== "message";
  });

  return sanitizedEntries.length > 0
    ? Object.fromEntries(sanitizedEntries)
    : undefined;
}

export function errorResponse(error: GatewayHttpError): Response {
  const details = sanitizeErrorDetails(error.details);
  return jsonResponse(
    {
      error: {
        code: error.code,
        ...(details ?? {}),
        message: error.message,
      },
    },
    error.status,
  );
}

export function internalErrorResponse(): Response {
  return jsonResponse(
    {
      error: {
        code: "internal_error",
        message: "Gateway encountered an unexpected internal error.",
      },
    },
    500,
  );
}
