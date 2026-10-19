import { describe, expect, test } from "bun:test";
import { RUNTIME_AUTH_RESOLVE_PATH, RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts";
import { GatewayRuntimeClient } from "../src/gateway.ts";
import { createRuntimeTestScope } from "./client-test-fixtures.ts";

const startServer = createRuntimeTestScope();

describe("@datacore/runtime-client Gateway Runtime client", () => {
test("gateway client resolves identity and appends forwarded events through the shared surface", async () => {
    const runtime = await startServer();

    const gatewayClient = new GatewayRuntimeClient({
      serviceBearerToken: runtime.gatewayToken,
      url: runtime.baseUrl,
    });

    const identity = await gatewayClient.checkGatewayAccess("gateway-service");
    expect(identity).toEqual({
      authenticatedAgentId: "gateway-service",
      effectiveAgentId: "gateway-service",
      forwardedAgentId: undefined,
      legacyShared: false,
      scopes: ["events:write", "forward_identity"],
    });

    await gatewayClient.appendGatewayEvent({
      content: "Gateway recorded governed usage",
      context: {
        effective_agent: "codex-worker",
        model: "gpt-6-sol",
        provider: "azure-openai",
        request_id: "request-1",
        usage: { input_tokens: 1, output_tokens: 2 },
      },
      forwardedAgentId: "codex-worker",
      project: "pkg-runtime-client",
      source: "gateway-service",
      type: "gateway_usage_recorded",
    });

    const eventsResponse = await fetch(new URL(RUNTIME_EVENTS_PATH, runtime.baseUrl), {
      headers: {
        Authorization: `Bearer ${runtime.bootstrapToken}`,
      },
    });
    const eventsPayload = (await eventsResponse.json()) as {
      readonly events: Array<{
        readonly content: string;
        readonly context?: Record<string, unknown>;
      }>;
    };
    expect(eventsPayload.events[0]).toMatchObject({
      content: "Gateway recorded governed usage",
      context: {
        authenticated_agent_id: "gateway-service",
        forwarded_agent_id: "codex-worker",
        provider: "azure-openai",
      },
    });

    const resolved = await fetch(new URL(RUNTIME_AUTH_RESOLVE_PATH, runtime.baseUrl), {
      headers: {
        Authorization: `Bearer ${runtime.gatewayToken}`,
        "X-Datacore-Forwarded-Agent": "codex-worker",
      },
    });
    expect(resolved.status).toBe(200);
  });
});
