import type { RuntimeClient, RuntimeEventEnvelope } from "../runtime/client.js";
import type { CliExecutorProfile, WorkerSessionDispatch } from "../executor/contract.js";

interface WorkEventInput {
  readonly attempt: number;
  readonly leaseId: string;
  readonly project: string;
  readonly taskId: string;
  readonly workerAgentId?: string;
  readonly workerSession?: WorkerSessionDispatch;
}

interface DispatchAuditInput extends WorkEventInput {
  readonly executor: Pick<CliExecutorProfile, "executorId">;
  readonly rationale?: Record<string, unknown>;
  /**
   * Runtime task-brief event id (ADR 0022 Phase B). Published under
   * `context.metadata.coordinator_dispatch.task_brief_event_id` — the
   * schema-compliant escape hatch defined by `_memory-context.json`'s
   * `metadata` field (additionalProperties: true). Optional; absent
   * when warm_start failed or was not invoked.
   */
  readonly taskBriefEventId?: string;
}

interface FailureAuditInput extends DispatchAuditInput {
  readonly failureClass: string;
  readonly failureDetail?: string;
}

/**
 * ADR 0027 pull dispatch. Coordinator records the intent; the host worker bridge
 * claims `intentId` and spawns. `summary` is what the bridge passes to the worker,
 * mirroring the `summary` the wrapper payload required.
 */
interface DispatchRequestedAuditInput extends DispatchAuditInput {
  readonly intentId: string;
  readonly summary: string;
  readonly taskComplexity?: string;
  readonly workspace?: string;
}

interface EscalationAuditInput extends WorkEventInput {
  readonly failureDetail?: string;
  readonly escalationReason: string;
  readonly rationale?: Record<string, unknown>;
}

export interface CoordinationAuditEmitterOptions {
  readonly coordinatorAgentId: string;
}

function trimOptional(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function optionalTargetAgent(workerAgentId?: string): Record<string, unknown> {
  const targetAgent = trimOptional(workerAgentId);
  return targetAgent ? { target_agent: targetAgent } : {};
}

/**
 * Builds the schema-compliant `metadata.coordinator_dispatch.*` payload
 * carried by Coordinator-emitted audit events (ADR 0022 Phase B).
 * `_memory-context.json` is sealed (additionalProperties: false), so new
 * Coordinator-owned fields go through the `metadata` escape hatch
 * (additionalProperties: true) rather than at the root of context — the
 * same pattern Step 1 established for task event contexts.
 */
function optionalCoordinatorDispatchMetadata(input: {
  readonly taskBriefEventId?: string;
}): Record<string, unknown> {
  const dispatch: Record<string, unknown> = {};
  const briefEventId = trimOptional(input.taskBriefEventId);
  if (briefEventId) {
    dispatch.task_brief_event_id = briefEventId;
  }
  if (Object.keys(dispatch).length === 0) {
    return {};
  }
  return { metadata: { coordinator_dispatch: dispatch } };
}

function optionalWorkerSession(workerSession?: WorkerSessionDispatch): Record<string, unknown> {
  if (!workerSession) {
    return {};
  }

  return {
    session_dispatch_mode: workerSession.mode,
    ...(workerSession.externalSessionId
      ? { external_session_id: workerSession.externalSessionId }
      : {}),
    ...(workerSession.fallbackReason
      ? { session_fallback_reason: workerSession.fallbackReason }
      : {}),
    ...(workerSession.sessionEventId
      ? { worker_session_event_id: workerSession.sessionEventId }
      : {}),
    ...(workerSession.recoveryReason
      ? { recovery_reason: workerSession.recoveryReason }
      : {}),
    ...(workerSession.tool ? { worker_tool: workerSession.tool } : {}),
  };
}

export class CoordinationAuditEmitter {
  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly options: CoordinationAuditEmitterOptions,
  ) {}

  private buildActorFields(workerAgentId?: string): {
    readonly forwardedAgentId?: string;
    readonly source: string;
    readonly context: Record<string, unknown>;
  } {
    const forwardedAgentId = trimOptional(workerAgentId);
    if (!forwardedAgentId) {
      return {
        context: {
          effective_agent: this.options.coordinatorAgentId,
        },
        source: this.options.coordinatorAgentId,
      };
    }

    return {
      context: {
        effective_agent: forwardedAgentId,
        proxy_agent: this.options.coordinatorAgentId,
      },
      forwardedAgentId,
      source: forwardedAgentId,
    };
  }

  async emitDispatchRequested(
    input: DispatchRequestedAuditInput,
  ): Promise<RuntimeEventEnvelope> {
    const actor = this.buildActorFields(input.workerAgentId);
    return await this.runtimeClient.appendEvent({
      content: `Requested dispatch of task ${input.taskId} via executor ${input.executor.executorId}.`,
      context: {
        attempt: input.attempt,
        executor_id: input.executor.executorId,
        intent_id: input.intentId,
        lease_id: input.leaseId,
        summary: input.summary,
        ...(input.taskComplexity ? { task_complexity: input.taskComplexity } : {}),
        ...(input.workspace ? { workspace: input.workspace } : {}),
        ...(input.rationale ?? {}),
        ...optionalWorkerSession(input.workerSession),
        ...optionalTargetAgent(input.workerAgentId),
        ...optionalCoordinatorDispatchMetadata({
          taskBriefEventId: input.taskBriefEventId,
        }),
        work_id: input.taskId,
        work_kind: "task",
        ...actor.context,
      },
      forwardedAgentId: actor.forwardedAgentId,
      project: input.project,
      source: actor.source,
      type: "coordination_dispatch_requested",
    });
  }

  async emitDispatched(input: DispatchAuditInput): Promise<RuntimeEventEnvelope> {
    const actor = this.buildActorFields(input.workerAgentId);
    return await this.runtimeClient.appendEvent({
      content: `Dispatched task ${input.taskId} via executor ${input.executor.executorId}.`,
      context: {
        attempt: input.attempt,
        executor_id: input.executor.executorId,
        lease_id: input.leaseId,
        ...(input.rationale ?? {}),
        ...optionalWorkerSession(input.workerSession),
        ...optionalTargetAgent(input.workerAgentId),
        ...optionalCoordinatorDispatchMetadata({
          taskBriefEventId: input.taskBriefEventId,
        }),
        work_id: input.taskId,
        work_kind: "task",
        ...actor.context,
      },
      forwardedAgentId: actor.forwardedAgentId,
      project: input.project,
      source: actor.source,
      type: "coordination_dispatched",
    });
  }

  async emitFailed(input: FailureAuditInput): Promise<RuntimeEventEnvelope> {
    const actor = this.buildActorFields(input.workerAgentId);
    return await this.runtimeClient.appendEvent({
      content: `Task ${input.taskId} failed in executor ${input.executor.executorId} (${input.failureClass}).`,
      context: {
        attempt: input.attempt,
        executor_id: input.executor.executorId,
        failure_class: input.failureClass,
        ...(input.failureDetail ? { failure_detail: input.failureDetail } : {}),
        lease_id: input.leaseId,
        ...(input.rationale ?? {}),
        ...optionalWorkerSession(input.workerSession),
        ...optionalTargetAgent(input.workerAgentId),
        work_id: input.taskId,
        work_kind: "task",
        ...actor.context,
      },
      forwardedAgentId: actor.forwardedAgentId,
      project: input.project,
      source: actor.source,
      type: "coordination_failed",
    });
  }

  async emitEscalated(input: EscalationAuditInput): Promise<RuntimeEventEnvelope> {
    const actor = this.buildActorFields(input.workerAgentId);
    return await this.runtimeClient.appendEvent({
      content: `Escalated task ${input.taskId}: ${input.escalationReason}.`,
      context: {
        escalation_reason: input.escalationReason,
        ...(input.failureDetail ? { failure_detail: input.failureDetail } : {}),
        lease_id: input.leaseId,
        ...(input.rationale ?? {}),
        ...optionalWorkerSession(input.workerSession),
        ...optionalTargetAgent(input.workerAgentId),
        work_id: input.taskId,
        work_kind: "task",
        ...actor.context,
      },
      forwardedAgentId: actor.forwardedAgentId,
      project: input.project,
      source: actor.source,
      type: "coordination_escalated",
    });
  }
}
