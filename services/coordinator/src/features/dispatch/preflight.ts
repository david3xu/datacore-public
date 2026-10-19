import { TASK_WAKE_READINESS_STATE } from "@datacore/lifecycle-vocabulary";
import type { TaskClaimer } from "../../claimer/service.js";
import type { TaskExecutionObserver } from "../../audit/observer.js";
import {
  buildExecutorMissingRationale,
  buildLifecycleActionUnroutableRationale,
  buildRetryEscalatedRationale,
  buildRouteFailureRationale,
  buildWakeReadinessBlockedRationale,
  buildWorkerLauncherNotLiveRationale,
  type DispatchRationale,
} from "../../audit/rationale.js";
import type { CliExecutor } from "../../executor/cli.js";
import type { CliExecutorProfile } from "../../executor/contract.js";
import { log } from "../../platform/logging/index.js";
import type { TaskRouter } from "../../router/service.js";
import { buildEscalatedBlockingInput, type EscalatedBlockingInput } from "./blocking.js";
import {
  launcherPresenceFailure,
  routeToLiveWorker,
  warnIfWorkspaceMappingDelegatedToBridge,
} from "./routing.js";
import type { CoordinatorServiceOptions, PreparedDispatchContext } from "./types.js";

type EscalationRecordInput = {
  readonly attempt: number;
  readonly blocking: EscalatedBlockingInput;
  readonly escalationReason: string;
  readonly lease: PreparedDispatchContext["claimLease"];
  readonly rationale: DispatchRationale;
  readonly task: PreparedDispatchContext["coordinatorTask"];
  readonly workerAgentId?: string;
};

interface DispatchTarget {
  readonly executor: CliExecutor;
  readonly profile: CliExecutorProfile;
}

export async function resolveDispatchTarget(input: {
  readonly prepared: PreparedDispatchContext;
  readonly router: TaskRouter;
  readonly executors: ReadonlyMap<string, CliExecutor>;
  readonly claimer: TaskClaimer;
  readonly observer: TaskExecutionObserver;
  readonly options: CoordinatorServiceOptions;
  readonly blockTaskForEscalatedFailure: (input: EscalatedBlockingInput) => Promise<void>;
}): Promise<DispatchTarget | undefined> {
  const { attempt, claimLease, coordinatorTask, lifecycleAction, teamState } = input.prepared;

  if (teamState.wakeReadiness.state === TASK_WAKE_READINESS_STATE.noEligibleWorker) {
    const rationale = buildWakeReadinessBlockedRationale(
      coordinatorTask,
      teamState.wakeReadiness.reason,
    );
    await escalateAndRelease(input, {
      attempt,
      blocking: buildEscalatedBlockingInput({
        failureClass: teamState.wakeReadiness.reason,
        project: claimLease.project,
        source: claimLease.claimantAgentId,
        task: coordinatorTask,
      }),
      escalationReason: teamState.wakeReadiness.reason,
      lease: claimLease,
      rationale,
      task: coordinatorTask,
    });
    log.warn("task_route_unmatched", {
      dispatch_rationale_code: rationale.code,
      project: coordinatorTask.project,
      reason: teamState.wakeReadiness.reason,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  if (lifecycleAction.escalationReason) {
    const rationale = buildLifecycleActionUnroutableRationale(
      coordinatorTask,
      lifecycleAction.escalationReason,
    );
    await escalateAndRelease(input, {
      attempt,
      blocking: buildEscalatedBlockingInput({
        failureClass: lifecycleAction.escalationReason,
        project: claimLease.project,
        source: claimLease.claimantAgentId,
        task: coordinatorTask,
      }),
      escalationReason: lifecycleAction.escalationReason,
      lease: claimLease,
      rationale,
      task: coordinatorTask,
    });
    log.warn("task_action_unroutable", {
      action: teamState.latestActionRequest?.action,
      dispatch_rationale_code: rationale.code,
      project: coordinatorTask.project,
      reason: lifecycleAction.escalationReason,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  let profile: CliExecutorProfile;
  try {
    profile = routeToLiveWorker(input.router, lifecycleAction.routedTask, teamState);
  } catch (error) {
    const rationale = buildRouteFailureRationale(lifecycleAction.routedTask, error);
    const message = rationale.detail;
    await escalateAndRelease(input, {
      attempt,
      blocking: buildEscalatedBlockingInput({
        failureClass: message,
        project: claimLease.project,
        ...(rationale.remediation ? { remediation: rationale.remediation } : {}),
        source: claimLease.claimantAgentId,
        task: coordinatorTask,
      }),
      escalationReason: message,
      lease: claimLease,
      rationale,
      task: coordinatorTask,
    });
    log.warn("task_route_unmatched", {
      dispatch_rationale_code: rationale.code,
      project: coordinatorTask.project,
      reason: message,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  // retry_budget is the maximum number of automated dispatch attempts, not a
  // retry count. A worker-side failure can be recorded without a matching
  // coordination_escalated event (for example, if the host bridge reports a
  // failed launch), so the event-derived attempt number is authoritative here.
  if (attempt > Math.max(1, profile.retryBudget)) {
    const escalationReason = `retry_budget_exhausted: attempt ${attempt} exceeds configured limit ${Math.max(1, profile.retryBudget)}`;
    const rationale = buildRetryEscalatedRationale(coordinatorTask, escalationReason);
    await escalateAndRelease(input, {
      attempt,
      blocking: buildEscalatedBlockingInput({
        failureClass: "retry_budget_exhausted",
        forwardedAgentId: profile.targetAgent,
        project: claimLease.project,
        source: profile.targetAgent,
        task: coordinatorTask,
      }),
      escalationReason,
      lease: claimLease,
      rationale,
      task: coordinatorTask,
      workerAgentId: profile.targetAgent,
    });
    log.warn("task_retry_budget_exhausted", {
      attempt,
      dispatch_rationale_code: rationale.code,
      project: coordinatorTask.project,
      retry_budget: profile.retryBudget,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  const executor = input.executors.get(profile.executorId);
  if (!executor) {
    const rationale = buildExecutorMissingRationale(lifecycleAction.routedTask, profile);
    await escalateAndRelease(input, {
      attempt,
      blocking: buildEscalatedBlockingInput({
        failureClass: rationale.detail,
        forwardedAgentId: profile.targetAgent,
        project: claimLease.project,
        source: profile.targetAgent,
        task: coordinatorTask,
      }),
      escalationReason: rationale.detail,
      lease: claimLease,
      rationale,
      task: coordinatorTask,
      workerAgentId: profile.targetAgent,
    });
    log.warn("executor_missing", {
      dispatch_rationale_code: rationale.code,
      executor_id: profile.executorId,
      project: coordinatorTask.project,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  const launcherFailure = launcherPresenceFailure(profile, teamState);
  if (launcherFailure) {
    const rationale = buildWorkerLauncherNotLiveRationale(
      lifecycleAction.routedTask,
      profile,
      launcherFailure.reason,
    );
    await escalateAndRelease(input, {
      attempt,
      blocking: buildEscalatedBlockingInput({
        failureClass: "worker_launcher_not_live",
        forwardedAgentId: profile.targetAgent,
        project: claimLease.project,
        remediation: rationale.remediation,
        source: profile.targetAgent,
        task: coordinatorTask,
      }),
      escalationReason: "worker_launcher_not_live",
      lease: claimLease,
      rationale,
      task: coordinatorTask,
      workerAgentId: profile.targetAgent,
    });
    log.warn("worker_launcher_not_live", {
      dispatch_rationale_code: rationale.code,
      executor_id: profile.executorId,
      project: coordinatorTask.project,
      reason: launcherFailure.reason,
      target_agent: profile.targetAgent,
      task_id: coordinatorTask.taskId,
    });
    return undefined;
  }

  warnIfWorkspaceMappingDelegatedToBridge(
    profile,
    lifecycleAction.routedTask,
    input.options.projectWorkspaces,
  );
  return { executor, profile };
}

async function escalateAndRelease(
  input: Parameters<typeof resolveDispatchTarget>[0],
  escalation: EscalationRecordInput,
): Promise<void> {
  await input.observer.recordEscalated({
    attempt: escalation.attempt,
    escalationReason: escalation.escalationReason,
    leaseId: escalation.lease.leaseId,
    project: escalation.lease.project,
    rationale: escalation.rationale,
    taskId: escalation.task.taskId,
    ...(escalation.workerAgentId ? { workerAgentId: escalation.workerAgentId } : {}),
  });
  await input.blockTaskForEscalatedFailure(escalation.blocking);
  await input.claimer.releaseClaim(escalation.lease);
}
