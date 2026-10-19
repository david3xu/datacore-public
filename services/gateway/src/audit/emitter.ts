import { RuntimeClientError } from "@datacore/runtime-client";
import { sleep } from "@datacore/workspace-tooling/time";
import type { GatewayUsageRecord } from "../provider/contract.js";
import type { RuntimeClient } from "../runtime/client.js";

export interface GatewayAuditActor {
  readonly effectiveAgentId: string;
  readonly project?: string;
  readonly requestId: string;
}

export interface GatewayAuditEmitterOptions {
  readonly gatewayAgentId: string;
  readonly retryAttempts: number;
  readonly retryDelayMs: number;
}

export class GatewayAuditEmitter {
  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly options: GatewayAuditEmitterOptions,
  ) {}

  private buildBaseContext(
    actor: GatewayAuditActor,
    provider: string,
    model: string,
  ): Record<string, unknown> {
    return {
      effective_agent: actor.effectiveAgentId,
      model,
      provider,
      proxy_agent: this.options.gatewayAgentId,
      request_id: actor.requestId,
    };
  }

  private async appendWithRetry(input: {
    readonly actor: GatewayAuditActor;
    readonly content: string;
    readonly context: Record<string, unknown>;
    readonly type: string;
  }): Promise<void> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.options.retryAttempts; attempt += 1) {
      try {
        await this.runtimeClient.appendGatewayEvent({
          content: input.content,
          context: input.context,
          project: input.actor.project,
          source: this.options.gatewayAgentId,
          type: input.type,
        });
        return;
      } catch (error) {
        lastError = error;
        if (attempt < this.options.retryAttempts) {
          await sleep(this.options.retryDelayMs);
        }
      }
    }

    const detail = lastError instanceof Error ? lastError.message : "unknown Runtime failure";
    throw new RuntimeClientError(
      `Gateway audit delivery failed after ${this.options.retryAttempts} attempts: ${detail}`,
    );
  }

  async emitRequestRecorded(input: GatewayAuditActor & {
    readonly model: string;
    readonly provider: string;
  }): Promise<void> {
    await this.appendWithRetry({
      actor: input,
      content: `Gateway recorded request ${input.requestId} for ${input.provider}/${input.model}.`,
      context: this.buildBaseContext(input, input.provider, input.model),
      type: "gateway_request_recorded",
    });
  }

  async emitPolicyDenied(input: GatewayAuditActor & {
    readonly denialReason: string;
    readonly model: string;
    readonly policyRuleId: string;
    readonly provider: string;
  }): Promise<void> {
    await this.appendWithRetry({
      actor: input,
      content: `Gateway denied request ${input.requestId} for ${input.provider}/${input.model}.`,
      context: {
        ...this.buildBaseContext(input, input.provider, input.model),
        denial_reason: input.denialReason,
        policy_rule_id: input.policyRuleId,
      },
      type: "gateway_policy_denied",
    });
  }

  async emitUsageRecorded(input: GatewayAuditActor & {
    readonly model: string;
    readonly phase?: string;
    readonly provider: string;
    readonly taskId?: string;
    readonly usage: GatewayUsageRecord;
  }): Promise<void> {
    await this.appendWithRetry({
      actor: input,
      content: `Gateway recorded usage for request ${input.requestId} on ${input.provider}/${input.model}.`,
      context: {
        ...this.buildBaseContext(input, input.provider, input.model),
        ...(input.phase ? { phase: input.phase } : {}),
        ...(input.taskId ? { task_id: input.taskId } : {}),
        usage: input.usage,
      },
      type: "gateway_usage_recorded",
    });
  }
}
