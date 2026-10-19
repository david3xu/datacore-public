import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startGatewayApp, type RunningGatewayApp } from "../../src/gateway/runtime.js";
import type { GatewayConfig, GatewayProviderSettings } from "../../src/config/index.js";
import {
  startOpenAiCompatibleStubServer,
  type OpenAiCompatibleStubServer,
} from "../../support/openai-compatible-stub.js";
import { startRuntimeStubServer, type RuntimeStubServer } from "../support/runtime-stub.js";

setDefaultTimeout(15_000);

let currentGateway: RunningGatewayApp | undefined;
let currentRuntime: RuntimeStubServer | undefined;
let currentProvider: OpenAiCompatibleStubServer | undefined;
let currentTempDir: string | undefined;

afterEach(async () => {
  await currentGateway?.shutdown();
  currentGateway = undefined;
  await currentRuntime?.stop();
  currentRuntime = undefined;
  await currentProvider?.stop();
  currentProvider = undefined;
  if (currentTempDir) {
    rmSync(currentTempDir, { force: true, recursive: true });
    currentTempDir = undefined;
  }
  await Bun.sleep(25);
});

function writePolicyFile(
  rules: ReadonlyArray<{
    readonly agents: readonly string[];
    readonly models: readonly string[];
    readonly providers: readonly string[];
    readonly rule_id: string;
  }> = [
    {
      agents: ["agent-alpha"],
      models: ["mock-echo-v1"],
      providers: ["mock"],
      rule_id: "allow-alpha",
    },
  ],
): string {
  currentTempDir = mkdtempSync(join(tmpdir(), "datacore-gateway-runtime-"));
  const policyPath = join(currentTempDir, "policy.json");
  writeFileSync(
    policyPath,
    JSON.stringify({
      default_action: "deny",
      rules,
    }),
  );
  return policyPath;
}

function gatewayConfig(
  policyPath: string,
  runtimeUrl: string,
  provider: GatewayProviderSettings = { adapter: "mock" },
): GatewayConfig {
  return {
    auditRetryAttempts: 2,
    auditRetryDelayMs: 5,
    gatewayAgentId: "datacore-gateway",
    httpPort: 0,
    policyPath,
    provider,
    runtimeAuthCacheMaxEntries: 64,
    runtimeAuthCacheTtlMs: 10_000,
    runtimeBearerToken: "gateway-token",
    runtimeUrl,
  };
}

async function fetchGatewayApp(
  gateway: RunningGatewayApp,
  init: RequestInit,
): Promise<Response> {
  const deadline = Date.now() + 10_000;
  let lastError: unknown;

  await Bun.sleep(10);

  while (Date.now() < deadline) {
    try {
      const headers = new Headers(init.headers);
      headers.set("Connection", "close");
      return await gateway.handle(
        new Request(`http://127.0.0.1:${gateway.httpPort}/v1/requests`, {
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

describe("Gateway app runtime wiring", () => {
  it("records request and usage events through the Runtime HTTP contract", async () => {
    currentRuntime = startRuntimeStubServer({
      callerTokens: {
        "caller-token": {
          authenticated_agent_id: "agent-alpha",
          effective_agent_id: "agent-alpha",
          legacy_shared: false,
          scopes: ["events:write"],
        },
      },
      gatewayToken: "gateway-token",
      gatewayTokenIdentity: {
        authenticated_agent_id: "datacore-gateway",
        effective_agent_id: "datacore-gateway",
        legacy_shared: false,
        scopes: ["events:write", "forward_identity"],
      },
    });

    currentGateway = startGatewayApp(
      gatewayConfig(writePolicyFile(), currentRuntime.url),
    );
    const gateway = currentGateway;

    const response = await fetchGatewayApp(gateway, {
      body: JSON.stringify({
        input: "hello runtime",
        model: "mock-echo-v1",
        provider: "mock",
        request_id: "req-1",
      }),
      headers: {
        Authorization: "Bearer caller-token",
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      request_id: "req-1",
    });
    expect(currentRuntime.events.map((event) => event.type)).toEqual([
      "gateway_request_recorded",
      "gateway_usage_recorded",
    ]);
    expect(currentRuntime.events[0]?.context).toMatchObject({
      effective_agent: "agent-alpha",
      model: "mock-echo-v1",
      provider: "mock",
      proxy_agent: "datacore-gateway",
      request_id: "req-1",
    });
  });

  it("propagates optional lifecycle context into gateway usage audit records", async () => {
    currentRuntime = startRuntimeStubServer({
      callerTokens: {
        "caller-token": {
          authenticated_agent_id: "agent-alpha",
          effective_agent_id: "agent-alpha",
          legacy_shared: false,
          scopes: ["events:write"],
        },
      },
      gatewayToken: "gateway-token",
      gatewayTokenIdentity: {
        authenticated_agent_id: "datacore-gateway",
        effective_agent_id: "datacore-gateway",
        legacy_shared: false,
        scopes: ["events:write", "forward_identity"],
      },
    });

    currentGateway = startGatewayApp(
      gatewayConfig(writePolicyFile(), currentRuntime.url),
    );
    const gateway = currentGateway;

    const response = await fetchGatewayApp(gateway, {
      body: JSON.stringify({
        context: {
          phase: "implementation",
          task_id: "DCP-LC2-1",
        },
        input: "hello lifecycle",
        model: "mock-echo-v1",
        provider: "mock",
        request_id: "req-lifecycle-1",
      }),
      headers: {
        Authorization: "Bearer caller-token",
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(currentRuntime.events[1]?.type).toBe("gateway_usage_recorded");
    expect(currentRuntime.events[1]?.context).toMatchObject({
      phase: "implementation",
      request_id: "req-lifecycle-1",
      task_id: "DCP-LC2-1",
    });
  });

  it("surfaces denied requests and persists the denial audit", async () => {
    currentRuntime = startRuntimeStubServer({
      callerTokens: {
        "caller-token": {
          authenticated_agent_id: "agent-alpha",
          effective_agent_id: "agent-alpha",
          legacy_shared: false,
          scopes: ["events:write"],
        },
      },
      gatewayToken: "gateway-token",
      gatewayTokenIdentity: {
        authenticated_agent_id: "datacore-gateway",
        effective_agent_id: "datacore-gateway",
        legacy_shared: false,
        scopes: ["events:write", "forward_identity"],
      },
    });

    currentTempDir = mkdtempSync(join(tmpdir(), "datacore-gateway-runtime-deny-"));
    const denyPolicyPath = join(currentTempDir, "policy.json");
    writeFileSync(
      denyPolicyPath,
      JSON.stringify({
        default_action: "deny",
        rules: [],
      }),
    );

    currentGateway = startGatewayApp(gatewayConfig(denyPolicyPath, currentRuntime.url));
    const gateway = currentGateway;

    const response = await fetchGatewayApp(gateway, {
      body: JSON.stringify({
        input: "hello runtime",
        model: "mock-echo-v1",
        provider: "mock",
        request_id: "req-2",
      }),
      headers: {
        Authorization: "Bearer caller-token",
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: {
        code: "policy_denied",
      },
    });
    expect(currentRuntime.events.map((event) => event.type)).toEqual([
      "gateway_request_recorded",
      "gateway_policy_denied",
    ]);
  });

  it("honors forwarded identity for policy and audit attribution", async () => {
    currentRuntime = startRuntimeStubServer({
      callerTokens: {
        "caller-token": {
          authenticated_agent_id: "gateway-operator",
          effective_agent_id: "gateway-operator",
          legacy_shared: false,
          scopes: ["events:write", "forward_identity"],
        },
      },
      gatewayToken: "gateway-token",
      gatewayTokenIdentity: {
        authenticated_agent_id: "datacore-gateway",
        effective_agent_id: "datacore-gateway",
        legacy_shared: false,
        scopes: ["events:write", "forward_identity"],
      },
    });

    currentTempDir = mkdtempSync(join(tmpdir(), "datacore-gateway-runtime-forward-"));
    const policyPath = join(currentTempDir, "policy.json");
    writeFileSync(
      policyPath,
      JSON.stringify({
        default_action: "deny",
        rules: [
          {
            agents: ["delegated-agent"],
            models: ["mock-echo-v1"],
            providers: ["mock"],
            rule_id: "allow-forwarded",
          },
        ],
      }),
    );

    currentGateway = startGatewayApp(gatewayConfig(policyPath, currentRuntime.url));
    const gateway = currentGateway;

    const response = await fetchGatewayApp(gateway, {
      body: JSON.stringify({
        input: "hello delegated runtime",
        model: "mock-echo-v1",
        provider: "mock",
        request_id: "req-3",
      }),
      headers: {
        Authorization: "Bearer caller-token",
        "Content-Type": "application/json",
        "X-Datacore-Forwarded-Agent": "delegated-agent",
      },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      request_id: "req-3",
    });
    expect(currentRuntime.events.map((event) => event.source)).toEqual([
      "datacore-gateway",
      "datacore-gateway",
    ]);
    expect(currentRuntime.events[0]?.context).toMatchObject({
      effective_agent: "delegated-agent",
      request_id: "req-3",
    });
  });

  it("routes allowed traffic through the openai-compatible adapter", async () => {
    currentRuntime = startRuntimeStubServer({
      callerTokens: {
        "caller-token": {
          authenticated_agent_id: "agent-alpha",
          effective_agent_id: "agent-alpha",
          legacy_shared: false,
          scopes: ["events:write"],
        },
      },
      gatewayToken: "gateway-token",
      gatewayTokenIdentity: {
        authenticated_agent_id: "datacore-gateway",
        effective_agent_id: "datacore-gateway",
        legacy_shared: false,
        scopes: ["events:write", "forward_identity"],
      },
    });
    currentProvider = startOpenAiCompatibleStubServer({
      apiKey: "provider-token",
      outputPrefix: "runtime-stub",
    });

    currentGateway = startGatewayApp(
      gatewayConfig(
        writePolicyFile([
          {
            agents: ["agent-alpha"],
            models: ["gpt-4o-mini"],
            providers: ["openai-compatible"],
            rule_id: "allow-openai-compatible",
          },
        ]),
        currentRuntime.url,
        {
          adapter: "openai-compatible",
          apiKey: "provider-token",
          baseUrl: currentProvider.url,
          requestPath: "/v1/chat/completions",
          timeoutMs: 1000,
        },
      ),
    );
    const gateway = currentGateway;

    const response = await fetchGatewayApp(gateway, {
      body: JSON.stringify({
        input: "hello provider",
        model: "gpt-4o-mini",
        provider: "openai-compatible",
        request_id: "req-4",
      }),
      headers: {
        Authorization: "Bearer caller-token",
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      output_text: "runtime-stub:gpt-4o-mini:hello provider",
      provider: "openai-compatible",
      request_id: "req-4",
      usage: {
        input_tokens: 2,
      },
    });
    expect(currentProvider.requests[0]?.body).toMatchObject({
      messages: [
        {
          content: "hello provider",
          role: "user",
        },
      ],
      model: "gpt-4o-mini",
      stream: false,
    });
    expect(currentRuntime.events.map((event) => event.type)).toEqual([
      "gateway_request_recorded",
      "gateway_usage_recorded",
    ]);
    expect(currentRuntime.events[1]?.context).toMatchObject({
      effective_agent: "agent-alpha",
      provider: "openai-compatible",
      request_id: "req-4",
      usage: {
        input_tokens: 2,
      },
    });
  });
});
