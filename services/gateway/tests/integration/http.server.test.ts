import { describe, expect, it, setDefaultTimeout } from "bun:test";

import { RuntimeIdentityCache } from "../../src/auth/cache.js";
import { GatewayService } from "../../src/gateway/service.js";
import { GatewayHealthService } from "../../src/health/service.js";
import { startGatewayHttpServer, type RunningGatewayHttpServer } from "../../src/http/server.js";
import { GatewayPolicyEngine } from "../../src/policy/service.js";
import { MockProviderAdapter } from "../../src/provider/mock.js";
import type { GatewayService as GatewayServiceContract } from "../../src/gateway/service.js";

type GatewayHttpService = Parameters<typeof startGatewayHttpServer>[0];
type GatewayHttpHealthService = Parameters<typeof startGatewayHttpServer>[1];

setDefaultTimeout(15_000);

async function fetchGateway(
  server: RunningGatewayHttpServer,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const deadline = Date.now() + 10_000;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const headers = new Headers(init?.headers);
      headers.set("Connection", "close");
      return await server.handle(
        new Request(`http://127.0.0.1:${server.port}${path}`, {
          ...init,
          headers,
        }),
      );
    } catch (error) {
      lastError = error;
      await Bun.sleep(25);
    }
  }

  throw lastError;
}

async function withGatewayHttpServer(
  gatewayService: GatewayHttpService,
  healthService: GatewayHttpHealthService,
  run: (server: RunningGatewayHttpServer) => Promise<void>,
): Promise<void> {
  const server: RunningGatewayHttpServer = startGatewayHttpServer(gatewayService, healthService, 0);
  try {
    await Bun.sleep(10);
    await run(server);
  } finally {
    await server.stop();
    await Bun.sleep(25);
  }
}

describe("Gateway HTTP server", () => {
  it("serves health and readiness endpoints", async () => {
    const healthService = new GatewayHealthService(
      {
        async checkGatewayAccess() {
          return {
            authenticatedAgentId: "datacore-gateway",
            effectiveAgentId: "datacore-gateway",
            legacyShared: false,
            scopes: ["events:write", "forward_identity"],
          };
        },
      },
      "datacore-gateway",
      1,
    );

    const gatewayService = new GatewayService(
      {
        async resolveIdentity() {
          return {
            authenticatedAgentId: "agent-alpha",
            effectiveAgentId: "agent-alpha",
            legacyShared: false,
            scopes: ["events:write"],
          };
        },
      },
      new RuntimeIdentityCache(10_000, 32),
      new GatewayPolicyEngine({
        defaultAction: "deny",
        rules: [
          {
            agents: ["agent-alpha"],
            models: ["mock-echo-v1"],
            providers: ["mock"],
            ruleId: "allow-alpha",
          },
        ],
      }),
      new Map([["mock", new MockProviderAdapter()]]),
      {
        async emitPolicyDenied() {},
        async emitRequestRecorded() {},
        async emitUsageRecorded() {},
      },
    );

    await withGatewayHttpServer(gatewayService, healthService, async (server) => {
      const health = await fetchGateway(server, "/health");
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({
        service: "datacore-gateway",
        status: "ok",
      });

      const ready = await fetchGateway(server, "/ready");
      expect(ready.status).toBe(200);
      expect(await ready.json()).toMatchObject({
        status: "ready",
      });
    });
  });

  it("executes allowed requests through the normalized ingress", async () => {
    const events: string[] = [];
    await withGatewayHttpServer(
      new GatewayService(
        {
          async resolveIdentity() {
            return {
              authenticatedAgentId: "agent-alpha",
              effectiveAgentId: "agent-alpha",
              legacyShared: false,
              scopes: ["events:write"],
            };
          },
        },
        new RuntimeIdentityCache(10_000, 32),
        new GatewayPolicyEngine({
          defaultAction: "deny",
          rules: [
            {
              agents: ["agent-alpha"],
              models: ["mock-echo-v1"],
              providers: ["mock"],
              ruleId: "allow-alpha",
            },
          ],
        }),
        new Map([["mock", new MockProviderAdapter()]]),
        {
          async emitPolicyDenied() {
            events.push("deny");
          },
          async emitRequestRecorded() {
            events.push("request");
          },
          async emitUsageRecorded() {
            events.push("usage");
          },
        },
      ),
      new GatewayHealthService(
        {
          async checkGatewayAccess() {
            return {
              authenticatedAgentId: "datacore-gateway",
              effectiveAgentId: "datacore-gateway",
              legacyShared: false,
              scopes: ["events:write", "forward_identity"],
            };
          },
        },
        "datacore-gateway",
        1,
      ),
      async (server) => {
        const response = await fetchGateway(server, "/v1/requests", {
          body: JSON.stringify({
            input: "hello",
            model: "mock-echo-v1",
            provider: "mock",
          }),
          headers: {
            Authorization: "Bearer caller-token",
            "Content-Type": "application/json",
          },
          method: "POST",
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          model: "mock-echo-v1",
          provider: "mock",
        });
        expect(events).toEqual(["request", "usage"]);
      },
    );
  });

  it("does not leak internal provider details in GatewayHttpError responses", async () => {
    await withGatewayHttpServer(
      new GatewayService(
        {
          async resolveIdentity() {
            return {
              authenticatedAgentId: "agent-alpha",
              effectiveAgentId: "agent-alpha",
              legacyShared: false,
              scopes: ["events:write"],
            };
          },
        },
        new RuntimeIdentityCache(10_000, 32),
        new GatewayPolicyEngine({
          defaultAction: "deny",
          rules: [
            {
              agents: ["agent-alpha"],
              models: ["mock-echo-v1"],
              providers: ["mock"],
              ruleId: "allow-alpha",
            },
          ],
        }),
        new Map([
          [
            "mock",
            {
              provider: "mock",
              async execute() {
                throw new Error("secret upstream response");
              },
            },
          ],
        ]),
        {
          async emitPolicyDenied() {
            throw new Error("should not be called");
          },
          async emitRequestRecorded() {},
          async emitUsageRecorded() {
            throw new Error("should not be called");
          },
        },
      ),
      new GatewayHealthService(
        {
          async checkGatewayAccess() {
            return {
              authenticatedAgentId: "datacore-gateway",
              effectiveAgentId: "datacore-gateway",
              legacyShared: false,
              scopes: ["events:write", "forward_identity"],
            };
          },
        },
        "datacore-gateway",
        1,
      ),
      async (server) => {
        const response = await fetchGateway(server, "/v1/requests", {
          body: JSON.stringify({
            input: "hello",
            model: "mock-echo-v1",
            provider: "mock",
            request_id: "req-provider-http-1",
          }),
          headers: {
            Authorization: "Bearer caller-token",
            "Content-Type": "application/json",
          },
          method: "POST",
        });

        expect(response.status).toBe(502);
        const payload = (await response.json()) as {
          error: Record<string, unknown>;
        };
        expect(payload.error).toMatchObject({
          code: "provider_request_failed",
          message: "Gateway could not complete the upstream provider request.",
          provider: "mock",
          request_id: "req-provider-http-1",
        });
        expect(JSON.stringify(payload)).not.toContain("secret upstream response");
        expect(Object.prototype.hasOwnProperty.call(payload.error, "detail")).toBe(false);
      },
    );
  });

  it("returns a generic message for unexpected internal server failures", async () => {
    await withGatewayHttpServer(
      {
        async execute() {
          throw new Error("internal stack detail");
        },
      } as unknown as GatewayServiceContract,
      new GatewayHealthService(
        {
          async checkGatewayAccess() {
            return {
              authenticatedAgentId: "datacore-gateway",
              effectiveAgentId: "datacore-gateway",
              legacyShared: false,
              scopes: ["events:write", "forward_identity"],
            };
          },
        },
        "datacore-gateway",
        1,
      ),
      async (server) => {
        const response = await fetchGateway(server, "/v1/requests", {
          body: JSON.stringify({
            input: "hello",
            model: "mock-echo-v1",
            provider: "mock",
          }),
          headers: {
            Authorization: "Bearer caller-token",
            "Content-Type": "application/json",
          },
          method: "POST",
        });

        expect(response.status).toBe(500);
        const payload = (await response.json()) as {
          error: { code: string; message: string };
        };
        expect(payload.error).toEqual({
          code: "internal_error",
          message: "Gateway encountered an unexpected internal error.",
        });
      },
    );
  });
});
