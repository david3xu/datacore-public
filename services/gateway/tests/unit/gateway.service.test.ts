import { describe, expect, it } from "bun:test";

import { RuntimeIdentityCache } from "../../src/auth/cache.js";
import { GatewayService } from "../../src/gateway/service.js";
import { RuntimeClientError } from "@datacore/runtime-client";
import { GatewayHttpError } from "../../src/gateway/errors.js";
import { GatewayPolicyEngine } from "../../src/policy/service.js";
import { MockProviderAdapter } from "../../src/provider/mock.js";
import type { RuntimeIdentityResolution } from "../../src/runtime/client.js";

function identity(
  agentId: string,
  overrides?: Partial<RuntimeIdentityResolution>,
): RuntimeIdentityResolution {
  return {
    authenticatedAgentId: agentId,
    effectiveAgentId: agentId,
    legacyShared: false,
    scopes: ["events:write"],
    ...overrides,
  };
}

describe("GatewayService", () => {
  it("allows approved requests and emits request plus usage audits", async () => {
    const events: string[] = [];
    const service = new GatewayService(
      {
        async resolveIdentity() {
          return identity("agent-alpha");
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
          throw new Error("should not be called");
        },
        async emitRequestRecorded() {
          events.push("request");
        },
        async emitUsageRecorded() {
          events.push("usage");
        },
      },
    );

    const result = await service.execute({
      bearerToken: "caller-token",
      payload: {
        input: "hello gateway",
        model: "mock-echo-v1",
        provider: "mock",
      },
    });

    expect(result.provider).toBe("mock");
    expect(result.output_text).toContain("hello gateway");
    expect(events).toEqual(["request", "usage"]);
  });

  it("preserves request input whitespace when sending to the provider", async () => {
    const service = new GatewayService(
      {
        async resolveIdentity() {
          return identity("agent-alpha");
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
      new Map([['mock', new MockProviderAdapter()]]),
      {
        async emitPolicyDenied() {
          throw new Error("should not be called");
        },
        async emitRequestRecorded() {
          return;
        },
        async emitUsageRecorded() {
          return;
        },
      },
    );

    const result = await service.execute({
      bearerToken: "caller-token",
      payload: {
        input: "  keep exact whitespace  ",
        model: "mock-echo-v1",
        provider: "mock",
      },
    });

    expect(result.output_text).toBe("mock:mock-echo-v1:  keep exact whitespace  ");
  });

  it("passes optional lifecycle context through to usage audit emission", async () => {
    let usageInput:
      | {
          readonly phase?: string;
          readonly taskId?: string;
        }
      | undefined;

    const service = new GatewayService(
      {
        async resolveIdentity() {
          return identity("agent-alpha");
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
          throw new Error("should not be called");
        },
        async emitRequestRecorded() {
          return;
        },
        async emitUsageRecorded(input) {
          usageInput = {
            phase: input.phase,
            taskId: input.taskId,
          };
        },
      },
    );

    await service.execute({
      bearerToken: "caller-token",
      payload: {
        context: {
          phase: "implementation",
          task_id: "DCP-LC2-1",
        },
        input: "hello gateway",
        model: "mock-echo-v1",
        provider: "mock",
      },
    });

    expect(usageInput).toEqual({
      phase: "implementation",
      taskId: "DCP-LC2-1",
    });
  });

  it("accepts camelCase taskId context and rejects invalid lifecycle phases", async () => {
    let usageInput:
      | {
          readonly phase?: string;
          readonly taskId?: string;
        }
      | undefined;

    const service = new GatewayService(
      {
        async resolveIdentity() {
          return identity("agent-alpha");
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
          throw new Error("should not be called");
        },
        async emitRequestRecorded() {
          return;
        },
        async emitUsageRecorded(input) {
          usageInput = {
            phase: input.phase,
            taskId: input.taskId,
          };
        },
      },
    );

    await service.execute({
      bearerToken: "caller-token",
      payload: {
        context: {
          phase: "review",
          taskId: "DCP-LC2-2",
        },
        input: "hello gateway",
        model: "mock-echo-v1",
        provider: "mock",
      },
    });

    expect(usageInput).toEqual({
      phase: "review",
      taskId: "DCP-LC2-2",
    });

    await expect(
      service.execute({
        bearerToken: "caller-token",
        payload: {
          context: {
            phase: "ship",
          },
          input: "hello gateway",
          model: "mock-echo-v1",
          provider: "mock",
        },
      }),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 422,
    } satisfies Partial<GatewayHttpError>);
  });

  it("denies requests outside policy and emits denial audit", async () => {
    const events: string[] = [];
    const service = new GatewayService(
      {
        async resolveIdentity() {
          return identity("agent-alpha");
        },
      },
      new RuntimeIdentityCache(10_000, 32),
      new GatewayPolicyEngine({
        defaultAction: "deny",
        rules: [],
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
    );

    await expect(
      service.execute({
        bearerToken: "caller-token",
        payload: {
          input: "hello gateway",
          model: "mock-echo-v1",
          provider: "mock",
        },
      }),
    ).rejects.toMatchObject({
      code: "policy_denied",
      status: 403,
    } satisfies Partial<GatewayHttpError>);

    expect(events).toEqual(["request", "deny"]);
  });

  it("rejects legacy shared identities before policy evaluation", async () => {
    const service = new GatewayService(
      {
        async resolveIdentity() {
          return identity("legacy-key", { legacyShared: true });
        },
      },
      new RuntimeIdentityCache(10_000, 32),
      new GatewayPolicyEngine({
        defaultAction: "deny",
        rules: [],
      }),
      new Map([["mock", new MockProviderAdapter()]]),
      {
        async emitPolicyDenied() {
          throw new Error("should not be called");
        },
        async emitRequestRecorded() {
          throw new Error("should not be called");
        },
        async emitUsageRecorded() {
          throw new Error("should not be called");
        },
      },
    );

    await expect(
      service.execute({
        bearerToken: "legacy-token",
        payload: {
          input: "hello gateway",
          model: "mock-echo-v1",
          provider: "mock",
        },
      }),
    ).rejects.toMatchObject({
      code: "legacy_shared_not_allowed",
      status: 403,
    } satisfies Partial<GatewayHttpError>);
  });

  it("sanitizes Runtime auth failures before returning them to callers", async () => {
    const service = new GatewayService(
      {
        async resolveIdentity() {
          throw new RuntimeClientError("secret auth backend detail", 403);
        },
      },
      new RuntimeIdentityCache(10_000, 32),
      new GatewayPolicyEngine({
        defaultAction: "deny",
        rules: [],
      }),
      new Map([["mock", new MockProviderAdapter()]]),
      {
        async emitPolicyDenied() {
          throw new Error("should not be called");
        },
        async emitRequestRecorded() {
          throw new Error("should not be called");
        },
        async emitUsageRecorded() {
          throw new Error("should not be called");
        },
      },
    );

    await expect(
      service.execute({
        bearerToken: "caller-token",
        payload: {
          input: "hello gateway",
          model: "mock-echo-v1",
          provider: "mock",
        },
      }),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "Gateway caller is not allowed to use this route.",
      status: 403,
    } satisfies Partial<GatewayHttpError>);
  });

  it("hides provider failure details while preserving code and request id", async () => {
    const service = new GatewayService(
      {
        async resolveIdentity() {
          return identity("agent-alpha");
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
              throw new Error("upstream token leak");
            },
          },
        ],
      ]),
      {
        async emitPolicyDenied() {
          throw new Error("should not be called");
        },
        async emitRequestRecorded() {
          return;
        },
        async emitUsageRecorded() {
          throw new Error("should not be called");
        },
      },
    );

    const originalError = console.error;
    const logLines: string[] = [];
    console.error = (...values: unknown[]) => {
      logLines.push(values.map(String).join(" "));
    };
    try {
      await expect(
        service.execute({
          bearerToken: "caller-token",
          payload: {
            input: "hello gateway",
            model: "mock-echo-v1",
            provider: "mock",
            request_id: "req-provider-1",
          },
        }),
      ).rejects.toMatchObject({
        code: "provider_request_failed",
        details: {
          provider: "mock",
          request_id: "req-provider-1",
        },
        message: "Gateway could not complete the upstream provider request.",
        status: 502,
      } satisfies Partial<GatewayHttpError>);
    } finally {
      console.error = originalError;
    }

    expect(logLines.join("\n")).not.toContain("upstream token leak");
    expect(logLines.join("\n")).toContain("upstream provider error message withheld");
  });

  it("hides Runtime audit failure details while preserving request id", async () => {
    const service = new GatewayService(
      {
        async resolveIdentity() {
          return identity("agent-alpha");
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
          throw new Error("should not be called");
        },
        async emitRequestRecorded() {
          return;
        },
        async emitUsageRecorded() {
          throw new Error("runtime host detail");
        },
      },
    );

    await expect(
      service.execute({
        bearerToken: "caller-token",
        payload: {
          input: "hello gateway",
          model: "mock-echo-v1",
          provider: "mock",
          request_id: "req-audit-1",
        },
      }),
    ).rejects.toMatchObject({
      code: "runtime_audit_unavailable",
      details: {
        request_id: "req-audit-1",
      },
      message: "Provider request completed but Gateway could not persist usage audit.",
      status: 503,
    } satisfies Partial<GatewayHttpError>);
  });
});
