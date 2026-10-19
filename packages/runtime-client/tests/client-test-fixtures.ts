import { afterEach } from "bun:test";
import {
  startMockRuntimeServer,
  type MockRuntimeServer,
} from "@datacore/platform-test-support/mock-runtime";

export interface ClientTestRuntime {
  readonly baseUrl: string;
  readonly bootstrapToken: string;
  readonly coordinatorToken: string;
  readonly gatewayToken: string;
}

export function createRuntimeTestScope(): () => Promise<ClientTestRuntime> {
  const runtimes: MockRuntimeServer[] = [];
  afterEach(async () => {
    while (runtimes.length > 0) await runtimes.pop()?.shutdown();
  });

  return async () => {
    const bootstrapToken = "bootstrap-token";
    const runtime = startMockRuntimeServer({
      defaultProject: "pkg-runtime-client",
      httpApiKey: bootstrapToken,
      httpPort: 0,
      taskEvidenceGateProjects: [],
    });
    runtimes.push(runtime);
    const [coordinator, gateway] = await Promise.all([
      runtime.createAgent({
        agentId: "coordinator-agent",
        scopes: ["events:read", "events:write", "forward_identity", "tasks:read", "tasks:write"],
      }),
      runtime.createAgent({
        agentId: "gateway-service",
        scopes: ["events:write", "forward_identity"],
      }),
    ]);
    return {
      baseUrl: runtime.baseUrl,
      bootstrapToken,
      coordinatorToken: coordinator.token,
      gatewayToken: gateway.token,
    };
  };
}

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    headers: { "content-type": "application/json" },
    status,
  });
}

export function encodeJsonHeaders(
  token: string,
  forwardedAgentId?: string,
): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    ...(forwardedAgentId ? { "X-Datacore-Forwarded-Agent": forwardedAgentId } : {}),
  };
}
