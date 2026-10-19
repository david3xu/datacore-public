import { TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import type { CliExecutorProfile } from "../../executor/contract.js";
import { log } from "../../platform/logging/index.js";
import { TaskRouter } from "../../router/service.js";
import type { RuntimeClient, RuntimeTask } from "../../runtime/client.js";
import { mapRuntimeTask } from "../dispatch/service.js";
import { forkRetryTask, nextRetryAttempt } from "../escalation/retry-fork.js";
import { COORDINATION_RECOVERED_EVENT_TYPE } from "../watchdog-events.js";

const RECOVERY_REASON_STALE = "stale_worker_session";

export interface WorkerSessionWatchdogOptions {
  readonly coordinatorAgentId: string;
  readonly enabled: boolean;
  readonly maxAttempts: number;
  readonly project: string;
  readonly scanLimit: number;
}

interface RecoveryCandidate {
  readonly attempt: number;
  readonly profile: CliExecutorProfile;
  readonly session: {
    readonly eventId: string;
    readonly externalSessionId: string;
    readonly tool: string;
    readonly updatedAt: string;
  };
  readonly task: RuntimeTask;
}

function recoveryContinuePrompt(input: RecoveryCandidate): string {
  return [
    "Continue the interrupted Datacore task from the existing worker session.",
    `Task: ${input.task.task_id}`,
    `Project: ${input.task.project}`,
    `Recovery reason: ${RECOVERY_REASON_STALE}`,
    `Prior worker session event: ${input.session.eventId}`,
    "First call warm_start for the task, inspect Runtime task state and evidence, then continue only unfinished work.",
    "When complete, blocked, failed, or ready for review, update Runtime with explicit evidence.",
  ].join("\n");
}

function recoveryContext(input: RecoveryCandidate): Record<string, unknown> {
  return {
    datacore_recovery_attempt: input.attempt,
    datacore_recovery_continue_prompt: recoveryContinuePrompt(input),
    datacore_recovery_external_session_id: input.session.externalSessionId,
    datacore_recovery_reason: RECOVERY_REASON_STALE,
    datacore_recovery_requested: true,
    datacore_recovery_worker_session_event_id: input.session.eventId,
    datacore_recovery_worker_tool: input.session.tool,
  };
}

export class WorkerSessionWatchdog {
  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly router: TaskRouter,
    private readonly options: WorkerSessionWatchdogOptions,
  ) {}

  async scheduleOnce(): Promise<void> {
    if (!this.options.enabled) {
      return;
    }

    const tasks = await this.runtimeClient.listTasks({
      limit: this.options.scanLimit,
      project: this.options.project,
      status: "active",
    });

    for (const task of tasks) {
      try {
        const candidate = await this.recoveryCandidate(task);
        if (!candidate) {
          continue;
        }
        await this.requeueForRecovery(candidate);
      } catch (error) {
        log.warn("worker_session_watchdog_task_failed", {
          error: errorMessageOrFallback(error, "unknown watchdog failure"),
          project: task.project,
          task_id: task.task_id,
        });
      }
    }
  }

  private async recoveryCandidate(task: RuntimeTask): Promise<RecoveryCandidate | undefined> {
    if (task.status !== TASK_STATUS.inProgress) {
      return undefined;
    }

    const coordinatorTask = mapRuntimeTask(task);
    const profile = this.router.routeTask(coordinatorTask);
    if (profile.sessionPolicy !== "resume_if_possible" || !profile.workerTool) {
      return undefined;
    }

    const sessions = await this.runtimeClient.listWorkerSessions({
      limit: 1,
      ownerAgent: profile.targetAgent,
      project: task.project,
      state: "stale",
      taskId: task.task_id,
      tool: profile.workerTool,
    });
    const session = sessions[0];
    if (!session || !session.resumeSupported) {
      return undefined;
    }

    // Attempts come from the task's own retry lineage rather than a window of
    // the project's newest recovery events, which undercounts when busy.
    const attempt = nextRetryAttempt(task, this.options.maxAttempts);
    if (attempt === undefined) {
      return undefined;
    }

    return {
      attempt,
      profile,
      session: {
        eventId: session.eventId,
        externalSessionId: session.externalSessionId,
        tool: session.tool,
        updatedAt: session.updatedAt,
      },
      task,
    };
  }

  private async requeueForRecovery(candidate: RecoveryCandidate): Promise<void> {
    const context = recoveryContext(candidate);
    await this.runtimeClient.appendEvent({
      content:
        `Worker-session watchdog requeued ${candidate.task.task_id} after stale worker session ${candidate.session.eventId}.`,
      context: {
        ...context,
        recovery_reason: RECOVERY_REASON_STALE,
        target_agent: candidate.profile.targetAgent,
        work_id: candidate.task.task_id,
        work_kind: "task",
      },
      project: candidate.task.project,
      source: this.options.coordinatorAgentId,
      type: COORDINATION_RECOVERED_EVENT_TYPE,
    });

    // Fork a retry instead of moving the in-progress task back to rework,
    // which the Runtime's status-regression guard refuses (see
    // escalation/retry-fork.ts).
    const retry = await forkRetryTask(
      this.runtimeClient,
      {
        assignedTo: candidate.profile.targetAgent,
        extraContext: context,
        original: candidate.task,
        reason: `stale worker session ${candidate.session.eventId}`,
        source: this.options.coordinatorAgentId,
      },
      candidate.attempt,
    );

    log.info("worker_session_watchdog_requeued", {
      attempt: candidate.attempt,
      project: candidate.task.project,
      retry_task_id: retry.retryTaskId,
      task_id: candidate.task.task_id,
      worker_session_event_id: candidate.session.eventId,
    });
  }
}
