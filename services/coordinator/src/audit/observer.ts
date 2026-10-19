import type { ExecutorResult, WorkerSessionDispatch } from "../executor/contract.js";
import { sanitizeExecutionFailureDetail } from "../platform/logging/failure-detail.js";
import type { CoordinationAuditEmitter } from "./emitter.js";
import type { DispatchRationale } from "./rationale.js";
import { dispatchRationaleContext } from "./rationale.js";

interface WorkObservationInput {
  readonly attempt: number;
  readonly executorId: string;
  readonly leaseId: string;
  readonly project: string;
  readonly rationale?: DispatchRationale;
  /**
   * Runtime task-brief event id captured from `warm_start({task_id})`
   * during dispatch preparation (ADR 0022 Phase B). When set, the audit
   * emitter publishes it under `context.metadata.coordinator_dispatch
   * .task_brief_event_id` so downstream consumers (workers, dashboards,
   * recovery watchdog) can re-fetch the brief that was active at
   * dispatch time. Optional because warm_start failures must not block
   * dispatch.
   */
  readonly taskBriefEventId?: string;
  readonly taskId: string;
  readonly workerAgentId?: string;
  readonly workerSession?: WorkerSessionDispatch;
}

interface ObserveExecutionInput extends WorkObservationInput {
  readonly escalateOnFailure?: boolean;
  readonly result: ExecutorResult;
}

interface ObserveDispatchErrorInput extends WorkObservationInput {
  readonly error: unknown;
  readonly escalateOnFailure?: boolean;
}

export type ObservationOutcome =
  | { readonly outcome: "succeeded" }
  | { readonly failureClass: string; readonly failureDetail?: string; readonly outcome: "failed" }
  | { readonly failureClass: string; readonly failureDetail?: string; readonly outcome: "escalated" };

export function isEscalatedObservationOutcome(
  outcome: ObservationOutcome,
): outcome is Extract<ObservationOutcome, { readonly outcome: "escalated" }> {
  return outcome.outcome === "escalated";
}

interface RecordDispatchRequestedInput extends WorkObservationInput {
  readonly intentId: string;
  readonly summary: string;
  readonly taskComplexity?: string;
  readonly workspace?: string;
}

interface RecordEscalatedInput {
  readonly attempt: number;
  readonly escalationReason: string;
  readonly leaseId: string;
  readonly project: string;
  readonly rationale?: DispatchRationale;
  readonly taskId: string;
  readonly workerAgentId?: string;
  readonly workerSession?: WorkerSessionDispatch;
}

function classifyFailure(result: ExecutorResult): string | undefined {
  if (result.failureClass) {
    return result.failureClass;
  }
  if (result.timedOut) {
    return "executor_timeout";
  }
  if (result.exitCode !== 0) {
    return "executor_exit_nonzero";
  }
  if (isBlank(result.stdout) && isBlank(result.stderr)) {
    return "executor_silent_success";
  }
  return undefined;
}

function isBlank(value: string): boolean {
  return value.trim().length === 0;
}

function classifyThrownError(error: unknown): string {
  if (error instanceof Error && error.name) {
    return error.name;
  }
  return "dispatch_error";
}

export class TaskExecutionObserver {
  constructor(private readonly auditEmitter: CoordinationAuditEmitter) {}

  async recordDispatched(input: WorkObservationInput): Promise<void> {
    await this.auditEmitter.emitDispatched({
      attempt: input.attempt,
      executor: { executorId: input.executorId },
      leaseId: input.leaseId,
      project: input.project,
      rationale: input.rationale ? dispatchRationaleContext(input.rationale) : undefined,
      taskBriefEventId: input.taskBriefEventId,
      taskId: input.taskId,
      workerAgentId: input.workerAgentId,
      workerSession: input.workerSession,
    });
  }

  /**
   * ADR 0027 pull dispatch. Records the intent for the host worker bridge to claim
   * instead of running an executor. Callers must not also record a dispatch for the
   * same attempt: push and pull are mutually exclusive per dispatch, and doing both
   * would let the bridge spawn a second worker against the same worktree.
   */
  async recordDispatchRequested(
    input: RecordDispatchRequestedInput,
  ): Promise<void> {
    await this.auditEmitter.emitDispatchRequested({
      attempt: input.attempt,
      executor: { executorId: input.executorId },
      intentId: input.intentId,
      leaseId: input.leaseId,
      project: input.project,
      summary: input.summary,
      taskBriefEventId: input.taskBriefEventId,
      taskComplexity: input.taskComplexity,
      taskId: input.taskId,
      workerAgentId: input.workerAgentId,
      workerSession: input.workerSession,
      workspace: input.workspace,
    });
  }

  async recordEscalated(input: RecordEscalatedInput): Promise<void> {
    await this.auditEmitter.emitEscalated({
      attempt: input.attempt,
      escalationReason: input.escalationReason,
      leaseId: input.leaseId,
      project: input.project,
      rationale: input.rationale ? dispatchRationaleContext(input.rationale) : undefined,
      taskId: input.taskId,
      workerAgentId: input.workerAgentId,
      workerSession: input.workerSession,
    });
  }

  async observeExecutionResult(input: ObserveExecutionInput): Promise<ObservationOutcome> {
    const failureClass = classifyFailure(input.result);
    if (!failureClass) {
      return { outcome: "succeeded" };
    }
    const failureDetail = sanitizeExecutionFailureDetail({
      preferredDetail: input.result.failureDetail,
      stderr: input.result.stderr,
      stdout: input.result.stdout,
    });

    await this.auditEmitter.emitFailed({
      attempt: input.attempt,
      executor: { executorId: input.executorId },
      failureClass,
      failureDetail,
      leaseId: input.leaseId,
      project: input.project,
      rationale: input.rationale ? dispatchRationaleContext(input.rationale) : undefined,
      taskId: input.taskId,
      workerAgentId: input.workerAgentId,
      workerSession: input.workerSession,
    });

    if (input.escalateOnFailure === false) {
      return {
        failureClass,
        failureDetail,
        outcome: "failed",
      };
    }

    await this.auditEmitter.emitEscalated({
      attempt: input.attempt,
      escalationReason: failureClass,
      failureDetail,
      leaseId: input.leaseId,
      project: input.project,
      rationale: input.rationale ? dispatchRationaleContext(input.rationale) : undefined,
      taskId: input.taskId,
      workerAgentId: input.workerAgentId,
      workerSession: input.workerSession,
    });

    return {
      failureClass,
      failureDetail,
      outcome: "escalated",
    };
  }

  async observeDispatchError(input: ObserveDispatchErrorInput): Promise<ObservationOutcome> {
    const failureClass = classifyThrownError(input.error);

    await this.auditEmitter.emitFailed({
      attempt: input.attempt,
      executor: { executorId: input.executorId },
      failureClass,
      leaseId: input.leaseId,
      project: input.project,
      rationale: input.rationale ? dispatchRationaleContext(input.rationale) : undefined,
      taskId: input.taskId,
      workerAgentId: input.workerAgentId,
      workerSession: input.workerSession,
    });

    if (input.escalateOnFailure === false) {
      return {
        failureClass,
        outcome: "failed",
      };
    }

    await this.auditEmitter.emitEscalated({
      attempt: input.attempt,
      escalationReason: failureClass,
      leaseId: input.leaseId,
      project: input.project,
      rationale: input.rationale ? dispatchRationaleContext(input.rationale) : undefined,
      taskId: input.taskId,
      workerAgentId: input.workerAgentId,
      workerSession: input.workerSession,
    });

    return {
      failureClass,
      outcome: "escalated",
    };
  }
}
