import { GatewayHttpError } from "../gateway/errors.js";
import type { GatewayService } from "../gateway/service.js";
import type { GatewayHealthService } from "../health/service.js";
import { readBearerToken, readJsonPayload } from "./request-parsing.js";
import {
  errorResponse,
  internalErrorResponse,
  jsonResponse,
} from "./responses.js";

export interface RunningGatewayHttpServer {
  readonly port: number;
  handle(request: Request): Promise<Response>;
  stop(): Promise<void>;
}

/** Bun rejects an idleTimeout above this many seconds. */
export const BUN_MAX_IDLE_TIMEOUT_SECONDS = 255;
/** Room beyond the provider wait for identity lookup, policy and audit. */
const GATEWAY_IDLE_HEADROOM_SECONDS = 15;

/**
 * How long Bun may keep a gateway request open without traffic, in seconds.
 *
 * Unset, Bun closes a connection after 10 s with no bytes sent. A gateway
 * request sends nothing while it waits on the provider, and the provider wait
 * defaults to 30 s (DATACORE_GATEWAY_PROVIDER_TIMEOUT_MS) -- so every
 * completion slower than 10 s was cut at the client although the gateway would
 * have returned it. Derived from the provider timeout so the two cannot drift.
 */
export function gatewayIdleTimeoutSeconds(providerTimeoutMs: number): number {
  const wanted = Math.ceil(providerTimeoutMs / 1000) + GATEWAY_IDLE_HEADROOM_SECONDS;
  return Math.min(BUN_MAX_IDLE_TIMEOUT_SECONDS, Math.max(1, wanted));
}

export function startGatewayHttpServer(
  gatewayService: GatewayService,
  healthService: GatewayHealthService,
  port: number,
  idleTimeoutSeconds?: number,
): RunningGatewayHttpServer {
  const handleRequest = async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/health") {
        return jsonResponse(healthService.healthPayload());
      }
      if (request.method === "GET" && url.pathname === "/ready") {
        const readiness = await healthService.readiness();
        return jsonResponse(readiness, readiness.status === "ready" ? 200 : 503);
      }
      if (request.method === "POST" && url.pathname === "/v1/requests") {
        const result = await gatewayService.execute({
          bearerToken: readBearerToken(request.headers.get("Authorization")),
          forwardedAgentId:
            request.headers.get("X-Datacore-Forwarded-Agent")?.trim() || undefined,
          payload: await readJsonPayload(request),
        });
        return jsonResponse(result, 200);
      }
      return jsonResponse({ error: { code: "not_found", message: "Not found." } }, 404);
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        return errorResponse(error);
      }
      return internalErrorResponse();
    }
  };
  const server = Bun.serve({
    fetch: handleRequest,
    ...(idleTimeoutSeconds !== undefined ? { idleTimeout: idleTimeoutSeconds } : {}),
    port,
  });

  return {
    handle: handleRequest,
    port: Number(server.port),
    async stop(): Promise<void> {
      await server.stop(true);
    },
  };
}
