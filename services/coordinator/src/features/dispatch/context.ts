import {
  isRunnableTaskStatus,
  isTaskStatus,
  isDispatchPreconditionBlocker,
  isFrontDoorOwnedTaskPhase,
  readContextString,
} from "@datacore/lifecycle-vocabulary";
import type { TaskClaimer } from "../../claimer/service.js";
import type { TaskExecutionObserver } from "../../audit/observer.js";
import { buildRetryEscalatedRationale } from "../../audit/rationale.js";
import type { TaskRouter } from "../../router/service.js";
import type { RuntimeTask } from "../../runtime/client.js";
import { log } from "../../platform/logging/index.js";
import type { TaskRetryStateReader } from "./retry-state.js";
import { applyReviewVerdictFollowThrough } from "./review-followthrough.js";
import {
  applyLifecycleAction,
  hasRuntimeReviewVerdict,
  mapRuntimeTask,
} from "./routing.js";
import type { CoordinatorServiceOptions, PreparedDispatchContext } from "./types.js";

export async function prepareDispatchContext(input: {
  readonly task: RuntimeTask;
  readonly claimer: TaskClaimer;
  readonly router: TaskRouter;
  readonly retryStateReader: TaskRetryStateReader;
  readonly observer: TaskExecutionObserver;
  readonly options: CoordinatorServiceOptions;
}): Promise<PreparedDispatchContext | undefined> {
  const coordinatorTask = mapRuntimeTask(input.task);

  // Front-door-owned phases have no expected Coordinator executor profile.
  // Skip before claiming so polling does not create claim churn or stale blocks.
  if (
    isFrontDoorOwnedTaskPhase(coordinatorTask.phase)
    && coordinatorTask.phase !== undefined
    && !input.router.coversPhase(coordinatorTask.phase)
  ) {
    log.debug("task_dispatch_skipped_front_door_phase", {
      phase: coordinatorTask.phase,
      project: coordinatorTask.project,
      reason: "Phase is owned by the front door and no executor profile declares it.",
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  const teamState = await input.claimer.getTaskTeamState({
    project: coordinatorTask.project,
    taskId: coordinatorTask.taskId,
  });
  if (!isTaskStatus(teamState.status) || !isRunnableTaskStatus(teamState.status)) {
    log.debug("task_dispatch_skipped_status", {
      project: coordinatorTask.project,
      status: teamState.status,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }
  if (teamState.wakeReadiness.state === "leased") {
    const failedLeaseEvent = teamState.lease
      ? input.task.events.find((event) =>
        event.type === "coordination_failed"
        && readContextString(event.context, "lease_id") === teamState.lease?.leaseId
        && (
          readContextString(event.context, "work_id") === coordinatorTask.taskId
          || readContextString(event.context, "task_id") === coordinatorTask.taskId
        )
      )
      : undefined;
    if (teamState.lease && failedLeaseEvent) {
      const release = await input.claimer.releaseClaim(teamState.lease);
      log.info("failed_dispatch_claim_released", {
        failure_event_id: failedLeaseEvent.event_id,
        lease_id: teamState.lease.leaseId,
        project: coordinatorTask.project,
        release_outcome: release.outcome,
        task_id: coordinatorTask.taskId,
      });
    }
    log.debug("task_wake_suppressed", {
      project: coordinatorTask.project,
      reason: failedLeaseEvent
        ? "The active dispatch attempt failed; its claim was released for retry-budget handling."
        : teamState.wakeReadiness.reason,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  // Runtime readiness includes work the worker itself must produce, such as a
  // review verdict or close lesson. Only the precondition subset blocks dispatch.
  const preconditionBlocker = teamState.lifecycleReadiness.blockers.find((blocker) =>
    isDispatchPreconditionBlocker(blocker.category)
  );
  if (preconditionBlocker) {
    log.debug("task_dispatch_skipped_precondition", {
      blocker_category: preconditionBlocker.category,
      project: coordinatorTask.project,
      reason: preconditionBlocker.reason,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  const lifecycleAction = applyLifecycleAction(coordinatorTask, teamState);
  const retryState = await input.retryStateReader.readTaskRetryState(input.task);
  const escalationReason = readContextString(
    retryState.latestEscalation?.context,
    "escalation_reason",
  );
  if (retryState.escalated) {
    const rationale = buildRetryEscalatedRationale(
      coordinatorTask,
      escalationReason ?? "retry budget already escalated",
    );
    log.info("task_retry_suppressed", {
      dispatch_rationale_code: rationale.code,
      failure_count: retryState.failureCount,
      project: coordinatorTask.project,
      task_id: coordinatorTask.taskId,
      escalation_reason: escalationReason,
    });
    return undefined;
  }

  const claimAttempt = await input.claimer.claimTask({
    leaseSeconds: input.options.claimLeaseSeconds,
    project: coordinatorTask.project,
    taskId: coordinatorTask.taskId,
  });
  if (claimAttempt.outcome !== "claimed" || !claimAttempt.lease) {
    return undefined;
  }

  const attempt = retryState.failureCount + 1;
  const reviewVerdict = teamState.latestReviewVerdict;
  if (hasRuntimeReviewVerdict(coordinatorTask, teamState) && reviewVerdict) {
    await applyReviewVerdictFollowThrough({
      claimer: input.claimer,
      observer: input.observer,
      params: {
        attempt,
        leaseId: claimAttempt.lease.leaseId,
        project: claimAttempt.lease.project,
        reviewTaskId: coordinatorTask.taskId,
        reviewerSource: claimAttempt.lease.claimantAgentId,
        reviewFor: teamState.reviewFor,
        verdict: reviewVerdict,
      },
      reworkIterationLimit: input.options.reworkIterationLimit,
    });
    await input.claimer.releaseClaim(claimAttempt.lease);
    return undefined;
  }

  return {
    attempt,
    claimLease: claimAttempt.lease,
    coordinatorTask,
    lifecycleAction,
    retryState,
    teamState,
  };
}
