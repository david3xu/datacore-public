import type { RuntimeClient, RuntimeIdentityResolution } from "../runtime/client.js";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";

export interface ReadinessCheckResult {
  readonly detail?: string;
  readonly ok: boolean;
}

export interface GatewayReadinessResult {
  readonly checks: {
    readonly policy: ReadinessCheckResult;
    readonly runtime: ReadinessCheckResult;
  };
  readonly status: "not_ready" | "ready";
}

export class GatewayHealthService {
  constructor(
    private readonly runtimeClient: Pick<RuntimeClient, "checkGatewayAccess">,
    private readonly gatewayAgentId: string,
    private readonly policyRuleCount: number,
  ) {}

  healthPayload(): Record<string, unknown> {
    return {
      service: "datacore-gateway",
      status: "ok",
    };
  }

  async readiness(): Promise<GatewayReadinessResult> {
    const policy: ReadinessCheckResult = {
      detail: `Loaded ${this.policyRuleCount} policy rule(s).`,
      ok: true,
    };

    let runtime: ReadinessCheckResult;
    try {
      const identity = await this.runtimeClient.checkGatewayAccess(this.gatewayAgentId);
      runtime = {
        detail: `Resolved Runtime identity ${formatIdentity(identity)}.`,
        ok: true,
      };
    } catch (error) {
      runtime = {
        detail: errorMessageOrFallback(error, "unknown error").trim() || "unknown error",
        ok: false,
      };
    }

    return {
      checks: {
        policy,
        runtime,
      },
      status: policy.ok && runtime.ok ? "ready" : "not_ready",
    };
  }
}

function formatIdentity(identity: RuntimeIdentityResolution): string {
  return identity.forwardedAgentId
    ? `${identity.authenticatedAgentId} -> ${identity.forwardedAgentId}`
    : identity.authenticatedAgentId;
}
