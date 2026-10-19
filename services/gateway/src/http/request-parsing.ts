import { GatewayHttpError } from "../gateway/errors.js";

export function readBearerToken(headerValue: string | null): string {
  if (!headerValue) {
    throw new GatewayHttpError(
      401,
      "unauthorized",
      "Authorization: Bearer <token> is required.",
    );
  }

  const match = /^Bearer\s+(.+)$/iu.exec(headerValue.trim());
  if (!match || !match[1]?.trim()) {
    throw new GatewayHttpError(
      401,
      "unauthorized",
      "Authorization: Bearer <token> is required.",
    );
  }

  return match[1].trim();
}

export async function readJsonPayload(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new GatewayHttpError(422, "invalid_request", "Request body must be valid JSON.");
  }
}
