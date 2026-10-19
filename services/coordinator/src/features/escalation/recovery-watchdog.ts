import { readContextString, TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-client/coordinator-contracts";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";

import { log } from "../../platform/logging/index.js";
import type {
  RuntimeClient,
  RuntimeTask,
  RuntimeTaskEvent,
} from "../../runtime/client.js";
import {
  COORDINATION_RECOVERED_EVENT_TYPE,
  latestTaskEventOfTypes,
  TASK_SIGNAL_EVENT_TYPES,
} from "../watchdog-events.js";
import { releaseStaleTaskClaim } from "./claim-release.js";
import { forkRetryTask, nextRetryAttempt, retryLineageOf } from "./retry-fork.js";

/**
 * Coordinator-side blocked-task recovery watchdog. Companion to
 * CoordinationEscalationWatchdog. Where the escalation watchdog
 * recovers tasks that a worker marked blocked with an escalation
 * signal, this watchdog recovers tasks that the Coordinator
 * itself blocked during preflight (e.g.
 * `project_workspace_mapping_missing`,
 * `worker_launcher_not_live`) AFTER the operator has resolved
 * the upstream root cause.
 *
 * Motivation: when Coordinator preflight rejects a dispatch, it
 * moves the task to status=blocked with an
 * `escalation_reason=<failure_class>` annotation. There is no
 * automatic transition out of that state — even after the
 * operator fixes the root cause (e.g. populates
 * DATACORE_WORKER_PROJECT_WORKSPACES in coordinator.env), the
 * task stays in `blocked` indefinitely because subsequent
 * task_update events with status=assigned are accepted by the
 * Runtime but do not re-enter the Coordinator poller's
 * RUNNABLE_TASK_STATUSES filter without an explicit signal
 * scoped to the previously-rejected failure class.
 *
 * Contract: operator (or remediation script) emits a
 * `task_update` event that keeps the task blocked:
 *   status: blocked
 *   context.metadata.coordinator_recovery_request: true
 *   context.metadata.expected_failure_class: <failure class>
 *
 * The signal must not move the task to `assigned`: the Runtime's
 * status-regression guard refuses blocked -> assigned, so a signal sent that
 * way (the contract before 2026-09-24) was rejected and never reached the
 * watchdog. blocked -> blocked is allowed.
 *
 * The watchdog verifies that `expected_failure_class` matches
 * the actual `escalation_reason` on the task (from the most
 * recent `task_block` or task_update event that placed the task
 * in blocked status). If matched, the watchdog forks a retry task
 * (see retry-fork.ts), restoring the original assignee, marks the
 * blocked task failed as superseded, and writes a
 * `coordination_recovered` audit event. The retry enters the
 * poller's runnable filter on the next tick.
 *
 * Why match `expected_failure_class` against the actual reason
 * instead of unconditionally unblocking: prevents stale or
 * misdirected recovery signals from unblocking tasks whose
 * actual blocker is different. If the operator asserts the
 * workspace mapping is fixed but the task was actually blocked
 * for a different reason (e.g. worker_launcher_not_live), the
 * watchdog refuses to recover, logs a debug event, and the
 * task stays blocked for human triage.
 *
 * Per-task attempt cap mirrors the escalation watchdog: prevents
 * a single task from thrashing between blocked and assigned if
 * the root cause keeps recurring. Counter reads from prior
 * `coordination_recovered` events for the same task.
 */

/**
 * Event types the watchdog inspects for the recovery signal.
 * task_update is the canonical signal source — operators emit
 * a task_update event with the recovery context after fixing
 * the upstream root cause. task_block is included so that a
 * worker or caller can attach the recovery signal directly to a
 * task_block event if needed for testability, though in
 * practice recovery signals come from task_update only.
 */
export interface CoordinationRecoveryWatchdogOptions {
  readonly coordinatorAgentId: string;
  readonly enabled: boolean;
  readonly maxAttempts: number;
  readonly project: string;
  readonly scanLimit: number;
}

interface RecoverySignal {
  readonly expectedFailureClass: string;
}

interface RecoveryCandidate {
  readonly attempt: number;
  readonly actualFailureClass: string;
  readonly expectedFailureClass: string;
  readonly originalAgent?: string;
  readonly task: RuntimeTask;
}

/**
 * Scans `task.events` newest-first for the latest event in
 * TASK_SIGNAL_EVENT_TYPES and checks whether IT carries
 * the recovery signal. Strictly latest-event-wins.
 *
 * Returns the expected_failure_class string if a valid signal
 * is present, undefined otherwise. The string is asserted by
 * the caller against the actual escalation_reason on the task
 * before the recovery is allowed to proceed.
 */
function findRecoverySignal(task: RuntimeTask): RecoverySignal | undefined {
  // The newest matching event decides; invalid latest signals never revive an older one.
  const event = latestTaskEventOfTypes(task, TASK_SIGNAL_EVENT_TYPES);
  const metadata = event?.context?.metadata;
  if (!isJsonObject(metadata) || metadata.coordinator_recovery_request !== true) {
    return undefined;
  }
  const expected = metadata.expected_failure_class;
  return typeof expected === "string" && expected.length > 0
    ? { expectedFailureClass: expected }
    : undefined;
}

/**
 * Reads the actual failure class that caused the task to be
 * blocked. Scans task.events newest-first for the most recent
 * event that placed the task in blocked status (status=blocked)
 * and reads its context.escalation_reason. Returns undefined if
 * no such annotation is present, in which case the watchdog
 * refuses to recover — the failure class match is load-bearing.
 */
function findActualFailureClass(task: RuntimeTask): string | undefined {
  for (let index = task.events.length - 1; index >= 0; index -= 1) {
    const event: RuntimeTaskEvent = task.events[index];
    if (event.status !== TASK_STATUS.blocked) {
      continue;
    }
    const context = event.context;
    if (!context) {
      continue;
    }
    const reason = readContextString(context, "escalation_reason");
    if (reason) {
      return reason;
    }
  }
  return undefined;
}

export class CoordinationRecoveryWatchdog {
  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly options: CoordinationRecoveryWatchdogOptions,
  ) {}

  async scheduleOnce(): Promise<void> {
    if (!this.options.enabled) {
      return;
    }

    const tasks = await this.runtimeClient.listTasks({
      limit: this.options.scanLimit,
      project: this.options.project,
      status: TASK_STATUS.blocked,
    });

    for (const task of tasks) {
      try {
        const candidate = await this.recoveryCandidate(task);
        if (!candidate) {
          continue;
        }
        await this.requeueForRecovery(candidate);
      } catch (error) {
        log.warn("coordination_recovery_watchdog_task_failed", {
          error: errorMessageOrFallback(error, "unknown recovery watchdog failure"),
          project: task.project,
          task_id: task.task_id,
        });
      }
    }
  }

  private async recoveryCandidate(task: RuntimeTask): Promise<RecoveryCandidate | undefined> {
    if (task.status !== TASK_STATUS.blocked) {
      return undefined;
    }

    const signal = findRecoverySignal(task);
    if (!signal) {
      return undefined;
    }

    const actualFailureClass = findActualFailureClass(task);
    if (!actualFailureClass) {
      log.debug("coordination_recovery_watchdog_no_failure_class", {
        project: task.project,
        task_id: task.task_id,
      });
      return undefined;
    }
    if (actualFailureClass !== signal.expectedFailureClass) {
      log.debug("coordination_recovery_watchdog_failure_class_mismatch", {
        actual_failure_class: actualFailureClass,
        expected_failure_class: signal.expectedFailureClass,
        project: task.project,
        task_id: task.task_id,
      });
      return undefined;
    }

    // Attempts come from the task's own retry lineage rather than a window of
    // the project's newest recovery events, which undercounts when busy.
    const attempt = nextRetryAttempt(task, this.options.maxAttempts);
    if (attempt === undefined) {
      log.debug("coordination_recovery_watchdog_attempt_cap_exceeded", {
        attempt: retryLineageOf(task).attempt + 1,
        max_attempts: this.options.maxAttempts,
        project: task.project,
        task_id: task.task_id,
      });
      return undefined;
    }

    return {
      actualFailureClass,
      attempt,
      expectedFailureClass: signal.expectedFailureClass,
      originalAgent: task.assigned_to,
      task,
    };
  }
  private async requeueForRecovery(candidate: RecoveryCandidate): Promise<void> {
    // Step 1: release the prior dispatch's claim before requeuing.
    // Same rationale as CoordinationEscalationWatchdog — the
    // dispatch service only releases claims on non-success
    // outcomes, so a blocked task may still carry an active
    // lease. Best-effort: tolerate 404 (already released or
    // expired).
    await releaseStaleTaskClaim(
      this.runtimeClient,
      candidate.task,
      "coordination_recovery_watchdog",
    );

    const recoveryContext: Record<string, unknown> = {
      datacore_recovery_actual_failure_class: candidate.actualFailureClass,
      datacore_recovery_attempt: candidate.attempt,
      datacore_recovery_expected_failure_class: candidate.expectedFailureClass,
      datacore_recovery_requested_by_watchdog: true,
    };

    await this.runtimeClient.appendEvent({
      content: `Coordinator recovery watchdog requeued ${candidate.task.task_id} after operator-requested recovery from failure class ${candidate.actualFailureClass}.`,
      context: {
        ...recoveryContext,
        ...(candidate.originalAgent ? { target_agent: candidate.originalAgent } : {}),
        work_id: candidate.task.task_id,
        work_kind: "task",
      },
      project: candidate.task.project,
      source: this.options.coordinatorAgentId,
      type: COORDINATION_RECOVERED_EVENT_TYPE,
    });
    // Fork a retry instead of moving the blocked task back to assigned, which
    // the Runtime's status-regression guard refuses (see retry-fork.ts).
    const retry = await forkRetryTask(
      this.runtimeClient,
      {
        ...(candidate.originalAgent ? { assignedTo: candidate.originalAgent } : {}),
        extraContext: recoveryContext,
        original: candidate.task,
        reason: `operator-requested recovery from failure class ${candidate.actualFailureClass}`,
        source: this.options.coordinatorAgentId,
      },
      candidate.attempt,
    );

    log.info("coordination_recovery_watchdog_requeued", {
      actual_failure_class: candidate.actualFailureClass,
      attempt: candidate.attempt,
      expected_failure_class: candidate.expectedFailureClass,
      project: candidate.task.project,
      retry_task_id: retry.retryTaskId,
      task_id: candidate.task.task_id,
    });
  }

}
