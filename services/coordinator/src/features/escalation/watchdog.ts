import { readContextString, TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import { log } from "../../platform/logging/index.js";
import type { RuntimeClient, RuntimeTask } from "../../runtime/client.js";
import {
  COORDINATION_RECOVERED_EVENT_TYPE,
  latestTaskEventOfTypes,
  TASK_SIGNAL_EVENT_TYPES,
} from "../watchdog-events.js";
import { releaseStaleTaskClaim } from "./claim-release.js";
import { forkRetryTask, nextRetryAttempt } from "./retry-fork.js";

/**
 * Coordinator-side escalation watchdog. Sub-phase 3 of Lever B
 * (model tiering) from the token-spend roadmap
 * (docs/architecture/token-spend-roadmap.md).
 *
 * Mirrors the existing `WorkerSessionWatchdog` pattern: poll a
 * filtered task slice, decide which tasks need recovery, write a
 * recovery audit event plus a task update that routes the task
 * back through the dispatch loop on different terms.
 *
 * The escalation watchdog requeues tasks that the worker marked
 * `blocked` with `context.escalation_requested=true` and
 * `context.original_complexity="routine"`. The requeue sets the
 * task back to `rework` status, restores the original assignee,
 * and writes `context.task_complexity="complex"` so that on
 * re-dispatch the bridge's `applyComplexityTiering` is a no-op
 * and the worker runs at the original premium tier rather than
 * the cheaper one that hit its capability ceiling.
 *
 * The watchdog also enforces a per-task escalation-attempt cap
 * to prevent a single task from thrashing between tiers
 * indefinitely. The counter reads from prior
 * `coordination_escalated` events for the same task; once the
 * count reaches `maxAttempts`, the task is left in `blocked`
 * status for human triage.
 */

// Watchdog requeues are recorded as coordination_recovered, the audit type all
// three Coordinator watchdogs share. coordination_escalated means the
// Coordinator gave up on a claimed dispatch and requires that lease; a watchdog
// requeue may have no lease, so writing it as coordination_escalated was refused
// by the Runtime ("must have required property 'lease_id'", full-platform proof
// on 504c1fd) and the watchdog never forked a retry.
const ESCALATION_REASON_CAPABILITY_CEILING = "capability_ceiling";

/**
 * Event types the watchdog inspects for the escalation signal.
 *
 *  - `task_block` is the actual type the Runtime writes when a
 *    worker (or any caller) PATCHes the task with status=blocked.
 *    The prompt fragment in Lever B sub-phase 2 directs the
 *    worker to call update_task with status=blocked, which goes
 *    through this path. So in practice the escalation signal
 *    almost always lives in a `task_block` event.
 *  - `task_update` covers the explicit case where a caller emits
 *    a task_update event directly with the escalation context
 *    (e.g. via the raw events API for testing or for clients
 *    that want to add escalation context after the initial
 *    block). Latest-event-wins across the union of these two
 *    types so a later non-signaling task_update can clear an
 *    earlier signaling task_block.
 */
export interface CoordinationEscalationWatchdogOptions {
  readonly coordinatorAgentId: string;
  readonly enabled: boolean;
  readonly maxAttempts: number;
  readonly project: string;
  readonly scanLimit: number;
}

interface EscalationSignal {
  readonly reason?: string;
}

interface EscalationCandidate {
  readonly attempt: number;
  readonly escalationReason?: string;
  readonly originalAgent?: string;
  readonly task: RuntimeTask;
}

/**
 * Scans `task.events` newest-first for the latest event in
 * `TASK_SIGNAL_EVENT_TYPES` and checks whether IT carries
 * the escalation signal. The contract from the worker prompt
 * (Lever B sub-phase 2) is exactly:
 *   status=blocked
 *   context.escalation_requested=true
 *   context.original_complexity="routine"
 *   context.escalation_reason="<one sentence>"
 *
 * Strictly latest-event-wins: if a worker writes an escalation
 * signal in a task_block and then later writes a non-escalation
 * task_update, the latest update overrides — older events that
 * DID carry the signal are ignored. This prevents stale signals
 * from triggering escalations after the worker has effectively
 * cleared them.
 *
 * Returns undefined when the task does not carry the signal so
 * the caller can no-op. The reason string is forwarded to the
 * audit event for operator visibility but is not load-bearing.
 */
function findEscalationSignal(task: RuntimeTask): EscalationSignal | undefined {
  // The newest matching event decides; invalid latest signals never revive an older one.
  const event = latestTaskEventOfTypes(task, TASK_SIGNAL_EVENT_TYPES);
  const context = event?.context;
  if (
    !context ||
    context.escalation_requested !== true ||
    context.original_complexity !== "routine"
  ) {
    return undefined;
  }
  return { reason: readContextString(context, "escalation_reason") };
}

export class CoordinationEscalationWatchdog {
  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly options: CoordinationEscalationWatchdogOptions,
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
        const candidate = await this.escalationCandidate(task);
        if (!candidate) {
          continue;
        }
        await this.requeueForEscalation(candidate);
      } catch (error) {
        log.warn("coordination_escalation_watchdog_task_failed", {
          error: errorMessageOrFallback(error, "unknown escalation watchdog failure"),
          project: task.project,
          task_id: task.task_id,
        });
      }
    }
  }

  private async escalationCandidate(task: RuntimeTask): Promise<EscalationCandidate | undefined> {
    if (task.status !== TASK_STATUS.blocked) {
      return undefined;
    }

    const signal = findEscalationSignal(task);
    if (!signal) {
      return undefined;
    }

    // The attempt comes from the task's own retry lineage. It used to be
    // counted from the newest maxAttempts+5 escalation events of the whole
    // project, which undercounts once other tasks escalate too.
    const attempt = nextRetryAttempt(task, this.options.maxAttempts);
    if (attempt === undefined) {
      return undefined;
    }

    return {
      attempt,
      escalationReason: signal.reason,
      originalAgent: task.assigned_to,
      task,
    };
  }

  private async requeueForEscalation(candidate: EscalationCandidate): Promise<void> {
    // Step 1: release the prior dispatch's claim before requeuing.
    // The existing dispatch service only releases on non-success
    // outcomes — a worker that exits 0 with status=blocked
    // (the Lever B escalation pattern) leaves the claim active
    // for the full lease TTL. Without this step, the requeued
    // task is blocked from being re-dispatched until the lease
    // expires (30s default). The watchdog is the right place to
    // do this because it explicitly transitions the task away
    // from the prior dispatch attempt.
    //
    // Best-effort: tolerate 404 (already released or expired).
    // If the release outright fails for some other reason, the
    // requeue still proceeds — the lease will eventually expire
    // on its own.
    await releaseStaleTaskClaim(
      this.runtimeClient,
      candidate.task,
      "coordination_escalation_watchdog",
    );

    const escalationContext: Record<string, unknown> = {
      datacore_escalation_attempt: candidate.attempt,
      datacore_escalation_reason: ESCALATION_REASON_CAPABILITY_CEILING,
      datacore_escalation_requested_by_watchdog: true,
      task_complexity: "complex",
    };
    if (candidate.escalationReason) {
      escalationContext.datacore_escalation_worker_reason = candidate.escalationReason;
    }

    await this.runtimeClient.appendEvent({
      content:
        `Coordinator escalation watchdog forked a retry of ${candidate.task.task_id} with task_complexity=complex after worker requested capability escalation.`,
      context: {
        ...escalationContext,
        recovery_reason: ESCALATION_REASON_CAPABILITY_CEILING,
        ...(candidate.originalAgent ? { target_agent: candidate.originalAgent } : {}),
        work_id: candidate.task.task_id,
        work_kind: "task",
      },
      project: candidate.task.project,
      source: this.options.coordinatorAgentId,
      type: COORDINATION_RECOVERED_EVENT_TYPE,
    });

    // Fork a retry instead of moving the blocked task back to rework, which
    // the Runtime's status-regression guard refuses (see retry-fork.ts).
    const retry = await forkRetryTask(
      this.runtimeClient,
      {
        ...(candidate.originalAgent ? { assignedTo: candidate.originalAgent } : {}),
        extraContext: escalationContext,
        original: candidate.task,
        reason: "worker requested capability escalation",
        source: this.options.coordinatorAgentId,
      },
      candidate.attempt,
    );

    log.info("coordination_escalation_watchdog_requeued", {
      attempt: candidate.attempt,
      project: candidate.task.project,
      retry_task_id: retry.retryTaskId,
      task_id: candidate.task.task_id,
    });
  }

}
