import { RuntimeClientError } from "@datacore/runtime-client";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { RuntimeIdentityCache } from "../auth/cache.js";
import type { GatewayAuditEmitter } from "../audit/emitter.js";
import type { GatewayUsageRecord, ProviderAdapter } from "../provider/contract.js";
import { GatewayPolicyEngine } from "../policy/service.js";
import type { RuntimeClient, RuntimeIdentityResolution } from "../runtime/client.js";
import { GatewayHttpError } from "./errors.js";
import {
  normalizeGatewayRequest,
  normalizePayload,
  type GatewayRequestPayload,
} from "./request-payload.js";

export interface GatewayExecutionResult {
  readonly model: string;
  readonly output_text: string;
  readonly provider: string;
  readonly request_id: string;
  readonly usage: GatewayUsageRecord;
}

function mapRuntimeAuthFailure(error: RuntimeClientError): GatewayHttpError {
  if (error.status === 401) {
    return new GatewayHttpError(
      401,
      "unauthorized",
      "Gateway could not authenticate the caller with Runtime.",
    );
  }
  if (error.status === 403) {
    return new GatewayHttpError(
      403,
      "forbidden",
      "Gateway caller is not allowed to use this route.",
    );
  }
  return new GatewayHttpError(
    503,
    "runtime_unavailable",
    "Gateway could not reach Runtime.",
  );
}

export class GatewayService {
  constructor(
    private readonly runtimeClient: Pick<RuntimeClient, "resolveIdentity">,
    private readonly identityCache: RuntimeIdentityCache,
    private readonly policyEngine: GatewayPolicyEngine,
    private readonly providerAdapters: ReadonlyMap<string, ProviderAdapter>,
    private readonly auditEmitter: Pick<
      GatewayAuditEmitter,
      "emitPolicyDenied" | "emitRequestRecorded" | "emitUsageRecorded"
    >,
  ) {}

  private async resolveCallerIdentity(input: {
    readonly bearerToken: string;
    readonly forwardedAgentId?: string;
  }): Promise<RuntimeIdentityResolution> {
    try {
      return await this.identityCache.resolve(input, async (entry) =>
        await this.runtimeClient.resolveIdentity(entry)
      );
    } catch (error) {
      if (error instanceof RuntimeClientError) {
        throw mapRuntimeAuthFailure(error);
      }
      throw error;
    }
  }

  private async emitRequestRecorded(
    actor: { readonly effectiveAgentId: string; readonly project?: string; readonly requestId: string },
    payload: GatewayRequestPayload,
  ): Promise<void> {
    try {
      await this.auditEmitter.emitRequestRecorded({
        effectiveAgentId: actor.effectiveAgentId,
        model: payload.model,
        project: actor.project,
        provider: payload.provider,
        requestId: actor.requestId,
      });
    } catch (error) {
      throw new GatewayHttpError(
        503,
        "runtime_audit_unavailable",
        "Gateway could not record the incoming request.",
        {
          request_id: actor.requestId,
        },
      );
    }
  }

  private async throwPolicyDenied(
    actor: { readonly effectiveAgentId: string; readonly project?: string; readonly requestId: string },
    payload: GatewayRequestPayload,
    decision: ReturnType<GatewayPolicyEngine["evaluate"]>,
  ): Promise<never> {
    try {
      await this.auditEmitter.emitPolicyDenied({
        denialReason: decision.reason ?? "provider_model_not_allowed",
        effectiveAgentId: actor.effectiveAgentId,
        model: payload.model,
        policyRuleId: decision.ruleId,
        project: actor.project,
        provider: payload.provider,
        requestId: actor.requestId,
      });
    } catch {
      throw new GatewayHttpError(
        503,
        "runtime_audit_unavailable",
        "Gateway denied the request but could not persist the denial audit.",
        {
          request_id: actor.requestId,
        },
      );
    }

    throw new GatewayHttpError(
      403,
      "policy_denied",
      "Gateway policy denied the request.",
      {
        denial_reason: decision.reason,
        policy_rule_id: decision.ruleId,
        request_id: actor.requestId,
      },
    );
  }

  async execute(input: {
    readonly bearerToken: string;
    readonly forwardedAgentId?: string;
    readonly payload: unknown;
  }): Promise<GatewayExecutionResult> {
    const payload = normalizePayload(input.payload);
    const identity = await this.resolveCallerIdentity({
      bearerToken: input.bearerToken,
      forwardedAgentId: input.forwardedAgentId,
    });

    if (identity.legacyShared) {
      throw new GatewayHttpError(
        403,
        "legacy_shared_not_allowed",
        "Gateway requires a per-agent Runtime token.",
      );
    }

    const actor = {
      effectiveAgentId: identity.effectiveAgentId,
      project: payload.project,
      requestId: payload.requestId,
    };

    await this.emitRequestRecorded(actor, payload);

    const decision = this.policyEngine.evaluate({
      effectiveAgentId: actor.effectiveAgentId,
      model: payload.model,
      provider: payload.provider,
    });

    if (decision.decision === "deny") {
      await this.throwPolicyDenied(actor, payload, decision);
    }

    const adapter = this.providerAdapters.get(payload.provider);
    if (!adapter) {
      throw new GatewayHttpError(
        422,
        "unsupported_provider",
        `Provider ${payload.provider} is not configured in this Gateway deployment.`,
        {
          provider: payload.provider,
          request_id: actor.requestId,
        },
      );
    }

    let providerResult: Awaited<ReturnType<ProviderAdapter["execute"]>>;
    try {
      providerResult = await adapter.execute(normalizeGatewayRequest(payload));
    } catch (error) {
      // The caller still gets the generic 502, but the operator needs the cause:
      // without this line a failed provider call left no trace anywhere. Only the
      // adapter's own fixed messages are logged verbatim; text that came from the
      // upstream provider may be sensitive (the tests treat it that way), so it
      // is withheld and only its presence is recorded.
      const message = errorMessage(error);
      const adapterOwned = /^(Timed out after|Failed to reach provider:|Provider returned invalid JSON|Provider returned HTTP \d+|Provider response )/.test(message);
      console.error(JSON.stringify({
        component: "gateway",
        detail: adapterOwned ? message : "upstream provider error message withheld",
        level: "error",
        msg: "provider_request_failed",
        provider: payload.provider,
        request_id: actor.requestId,
        ts: new Date().toISOString(),
      }));
      throw new GatewayHttpError(
        502,
        "provider_request_failed",
        "Gateway could not complete the upstream provider request.",
        {
          provider: payload.provider,
          request_id: actor.requestId,
        },
      );
    }

    try {
      await this.auditEmitter.emitUsageRecorded({
        effectiveAgentId: actor.effectiveAgentId,
        model: payload.model,
        phase: payload.context?.phase,
        project: actor.project,
        provider: payload.provider,
        requestId: actor.requestId,
        taskId: payload.context?.taskId,
        usage: providerResult.usage,
      });
    } catch {
      throw new GatewayHttpError(
        503,
        "runtime_audit_unavailable",
        "Provider request completed but Gateway could not persist usage audit.",
        {
          request_id: actor.requestId,
        },
      );
    }

    return {
      model: payload.model,
      output_text: providerResult.outputText,
      provider: payload.provider,
      request_id: actor.requestId,
      usage: providerResult.usage,
    };
  }
}
