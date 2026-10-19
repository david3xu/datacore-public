import { randomUUID } from "node:crypto";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import type { TaskClaimer } from "../../claimer/service.js";
import type { TaskExecutionObserver, ObservationOutcome } from "../../audit/observer.js";
import { buildDispatchPreflightFailedRationale } from "../../audit/rationale.js";
import type { CliExecutor } from "../../executor/cli.js";
import type { CliExecutorProfile } from "../../executor/contract.js";
import { log } from "../../platform/logging/index.js";
import type { WorkerSessionSelector } from "../worker-sessions/selector.js";
import type { WorkerSessionCloser } from "../worker-sessions/closer.js";
import type { NonSuccessOutcomeInput, PreparedDispatchContext } from "./types.js";
import type { TaskRetryState } from "./retry-state.js";

export async function executeDispatchAttempt(input: {
  readonly attempt: number;
  readonly claimLease: PreparedDispatchContext["claimLease"];
  readonly coordinatorTask: PreparedDispatchContext["coordinatorTask"];
  readonly executor: CliExecutor;
  readonly escalateOnFailure: boolean;
  readonly profile: CliExecutorProfile;
  readonly retryState: TaskRetryState;
  readonly routedTask: PreparedDispatchContext["coordinatorTask"];
  readonly claimer: TaskClaimer;
  readonly observer: TaskExecutionObserver;
  readonly workerSessionSelector: WorkerSessionSelector;
  readonly workerSessionCloser: WorkerSessionCloser;
  readonly handleNonSuccessOutcome: (input: NonSuccessOutcomeInput) => Promise<void>;
}): Promise<{ readonly outcome: ObservationOutcome } | undefined> {
  let workerSession;
  let outcome: ObservationOutcome;
  try {
    workerSession = await input.workerSessionSelector.select(input.routedTask, input.profile);
    const taskBriefEventId = await resolveTaskBriefEventId(input.claimer, {
      project: input.claimLease.project,
      targetAgent: input.profile.targetAgent,
      taskId: input.coordinatorTask.taskId,
    });

    // Pull profiles publish an intent for the host bridge. The early return
    // keeps this path exclusive from the push executor and dispatch audit.
    if (input.profile.dispatchMode === "pull") {
      await input.observer.recordDispatchRequested({
        attempt: input.attempt,
        executorId: input.profile.executorId,
        intentId: randomUUID(),
        leaseId: input.claimLease.leaseId,
        project: input.claimLease.project,
        summary: input.routedTask.summary,
        taskBriefEventId,
        taskId: input.coordinatorTask.taskId,
        workerAgentId: input.profile.targetAgent,
        workerSession,
        workspace: input.profile.workingDirectory,
      });
      return undefined;
    }

    await input.observer.recordDispatched({
      attempt: input.attempt,
      executorId: input.profile.executorId,
      leaseId: input.claimLease.leaseId,
      project: input.claimLease.project,
      taskBriefEventId,
      taskId: input.coordinatorTask.taskId,
      workerAgentId: input.profile.targetAgent,
      workerSession,
    });

    const result = await input.executor.execute(input.routedTask, workerSession, {
      taskBriefEventId,
    });
    await closeNewWorkerSession(
      {
        claimLease: input.claimLease,
        coordinatorTask: input.coordinatorTask,
        profile: input.profile,
        workerSession,
        workerSessionCloser: input.workerSessionCloser,
      },
      result.completedAt,
    );

    outcome = await input.observer.observeExecutionResult({
      attempt: input.attempt,
      escalateOnFailure: input.escalateOnFailure,
      executorId: input.profile.executorId,
      leaseId: input.claimLease.leaseId,
      project: input.claimLease.project,
      rationale: result.failureClass
        ? buildDispatchPreflightFailedRationale(
          input.routedTask,
          input.profile,
          result.failureClass,
        )
        : undefined,
      result,
      taskId: input.coordinatorTask.taskId,
      workerAgentId: input.profile.targetAgent,
      workerSession,
    });
  } catch (error) {
    outcome = await input.observer.observeDispatchError({
      attempt: input.attempt,
      error,
      escalateOnFailure: input.escalateOnFailure,
      executorId: input.profile.executorId,
      leaseId: input.claimLease.leaseId,
      project: input.claimLease.project,
      rationale: buildDispatchPreflightFailedRationale(
        input.routedTask,
        input.profile,
        error instanceof Error ? error.name : "dispatch_error",
      ),
      taskId: input.coordinatorTask.taskId,
      workerAgentId: input.profile.targetAgent,
      workerSession,
    });
    await input.handleNonSuccessOutcome({
      claimLease: input.claimLease,
      coordinatorTask: input.coordinatorTask,
      outcome,
      targetAgent: input.profile.targetAgent,
    });
    const failureClass =
      outcome.outcome === "succeeded" ? "unknown_dispatch_error" : outcome.failureClass;
    log.warn("task_dispatch_error", {
      executor_id: input.profile.executorId,
      failure_class: failureClass,
      failure_count: input.retryState.failureCount,
      outcome: outcome.outcome,
      project: input.coordinatorTask.project,
      retry_budget: input.profile.retryBudget,
      task_id: input.coordinatorTask.taskId,
    });
    return undefined;
  }

  return { outcome };
}

async function resolveTaskBriefEventId(
  claimer: TaskClaimer,
  input: { readonly project: string; readonly targetAgent: string; readonly taskId: string },
): Promise<string | undefined> {
  try {
    const response = await claimer.warmStart({
      agent: input.targetAgent,
      project: input.project,
      taskId: input.taskId,
    });
    return response.task_brief?.brief_event_id;
  } catch (error) {
    log.warn("task_brief_unavailable", {
      project: input.project,
      reason: errorMessageOrFallback(error, "warm_start failed"),
      target_agent: input.targetAgent,
      task_id: input.taskId,
    });
    return undefined;
  }
}

async function closeNewWorkerSession(
  input: {
    readonly claimLease: PreparedDispatchContext["claimLease"];
    readonly coordinatorTask: PreparedDispatchContext["coordinatorTask"];
    readonly profile: CliExecutorProfile;
    readonly workerSession: Awaited<ReturnType<WorkerSessionSelector["select"]>>;
    readonly workerSessionCloser: WorkerSessionCloser;
  },
  completedAt: string,
): Promise<void> {
  const { profile, workerSession } = input;
  if (workerSession?.mode !== "new_session" || !profile.workerTool) {
    return;
  }

  try {
    await input.workerSessionCloser.closeAfterNewSessionDispatch({
      closedAt: completedAt,
      project: input.claimLease.project,
      targetAgent: profile.targetAgent,
      taskId: input.coordinatorTask.taskId,
      tool: profile.workerTool,
    });
  } catch (error) {
    log.warn("worker_session_auto_close_failed", {
      error: errorMessageOrFallback(error, "unknown close failure"),
      project: input.claimLease.project,
      target_agent: profile.targetAgent,
      task_id: input.coordinatorTask.taskId,
      tool: profile.workerTool,
    });
  }
}
