import type { CoordinatorHealthService } from "../health/service.js";

export interface RunningCoordinatorHttpServer {
  readonly port: number;
  stop(): Promise<void>;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    headers: {
      "content-type": "application/json",
    },
    status,
  });
}

export function startCoordinatorHttpServer(
  healthService: CoordinatorHealthService,
  port: number,
): RunningCoordinatorHttpServer {
  const server = Bun.serve({
    fetch: async (request) => {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/health") {
        return jsonResponse(healthService.healthPayload());
      }
      if (request.method === "GET" && url.pathname === "/ready") {
        const readiness = await healthService.readiness();
        return jsonResponse(readiness, readiness.status === "ready" ? 200 : 503);
      }
      return jsonResponse({ error: "Not found." }, 404);
    },
    port,
  });

  return {
    port: Number(server.port),
    async stop(): Promise<void> {
      await server.stop(true);
    },
  };
}
