import { REVIEW_VERDICT, TASK_PHASE, TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import { PermanentError } from "../../platform/errors/index.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { MemoryService } from "../memory/service.js";
import { appendTaskReviewVerdict } from "./commands.js";
import {
  normalizeReviewVerdictInput,
  normalizeTaskIdentifier,
} from "./normalization.js";
import type {
  TaskReviewReconciliationResult,
  TaskReviewVerdictResult,
  TaskReviewVerdictView,
  TaskView,
} from "./types.js";

export interface RecordTaskReviewVerdictInput {
  readonly content: string;
  readonly evidence?: readonly string[];
  readonly project?: string;
  readonly source: string;
  readonly taskId: string;
  readonly verdict: string;
}

export interface ReconcileReviewTaskInput {
  readonly project?: string;
  readonly source: string;
  readonly taskId: string;
}

interface ReviewDependencies {
  readonly identity?: AuthenticatedRequestIdentity;
  readonly memoryService: MemoryService;
  readExistingTask(project: string | undefined, taskId: string): Promise<TaskView>;
}

async function appendReviewTerminalEvent(
  dependencies: ReviewDependencies,
  input: {
    readonly mode: "atomic" | "reconcile";
    readonly source: string;
    readonly task: TaskView;
    readonly verdict: TaskReviewVerdictView;
  },
): Promise<StoredEvent | undefined> {
  if (input.task.status === TASK_STATUS.completed || input.task.status === TASK_STATUS.blocked || input.task.status === TASK_STATUS.failed) {
    return undefined;
  }

  const targetStatus = input.verdict.verdict === REVIEW_VERDICT.escalated ? TASK_STATUS.blocked : TASK_STATUS.completed;
  const evidence = [...new Set([
    ...input.verdict.evidence,
    `review_verdict_event:${input.verdict.eventId}`,
    input.mode === "atomic" ? "review_task_terminalized" : "review_task_reconciled",
  ])];
  const type = targetStatus === "completed" ? "task_complete" : "task_block";
  const action =
    input.mode === "atomic"
      ? "review_verdict_atomic_terminal_state"
      : "review_verdict_terminal_state";
  const content =
    targetStatus === "completed"
      ? `Review verdict ${input.verdict.verdict} recorded in ${input.verdict.eventId}; writing terminal task_complete.`
      : `Review verdict ${input.verdict.verdict} recorded in ${input.verdict.eventId}; blocking review task for escalation follow-up.`;

  return await dependencies.memoryService.appendEvent(
    {
      content,
      context: {
        evidence,
        metadata: {
          reconciliation_kind: action,
          review_verdict: input.verdict.verdict,
          review_verdict_event_id: input.verdict.eventId,
        },
        phase: "review",
        ...(input.task.reviewFor ? { review_for: input.task.reviewFor } : {}),
        status: targetStatus,
        summary: input.task.summary,
        task_id: input.task.taskId,
        ...(input.task.assignedTo ? { assigned_to: input.task.assignedTo } : {}),
        ...(input.task.taskType ? { task_type: input.task.taskType } : {}),
      },
      project: input.task.project,
      source: input.source,
      type,
    },
    dependencies.identity,
  );
}

export async function recordTaskReviewVerdict(
  input: RecordTaskReviewVerdictInput,
  dependencies: ReviewDependencies,
): Promise<TaskReviewVerdictResult> {
  const result = await appendTaskReviewVerdict({
    identity: dependencies.identity,
    memoryService: dependencies.memoryService,
    normalizeReviewVerdict: normalizeReviewVerdictInput,
    normalizeTaskId: normalizeTaskIdentifier,
    readExistingTask: dependencies.readExistingTask,
    request: input,
  });
  const task = await dependencies.readExistingTask(input.project, result.taskId);
  const verdict = task.latestReviewVerdict;
  if (!verdict || verdict.eventId !== result.event.eventId) {
    throw new PermanentError(
      "Recorded review verdict was not replayed into task state.",
      500,
      {
        event_id: result.event.eventId,
        task_id: result.taskId,
      },
    );
  }

  const terminalEvent = await appendReviewTerminalEvent(dependencies, {
    mode: "atomic",
    source: input.source,
    task,
    verdict,
  });
  return {
    ...result,
    terminalEvent,
    terminalStatus: terminalEvent
      ? (verdict.verdict === REVIEW_VERDICT.escalated ? TASK_STATUS.blocked : TASK_STATUS.completed)
      : undefined,
  };
}

export async function reconcileReviewTask(
  input: ReconcileReviewTaskInput,
  dependencies: ReviewDependencies,
): Promise<TaskReviewReconciliationResult> {
  const taskId = normalizeTaskIdentifier(input.taskId);
  const task = await dependencies.readExistingTask(input.project, taskId);
  if (task.phase !== TASK_PHASE.review) {
    return {
      action: "skipped",
      reason: "task_is_not_review_phase",
      statusAfter: task.status,
      statusBefore: task.status,
      taskId: task.taskId,
    };
  }
  if (!task.latestReviewVerdict) {
    return {
      action: "skipped",
      reason: "missing_review_verdict",
      reviewFor: task.reviewFor,
      statusAfter: task.status,
      statusBefore: task.status,
      taskId: task.taskId,
    };
  }
  if (task.status === TASK_STATUS.completed || task.status === TASK_STATUS.blocked || task.status === TASK_STATUS.failed) {
    return {
      action: "skipped",
      latestReviewVerdict: task.latestReviewVerdict,
      reason: "task_already_terminal",
      reviewFor: task.reviewFor,
      statusAfter: task.status,
      statusBefore: task.status,
      taskId: task.taskId,
    };
  }

  const verdict = task.latestReviewVerdict;
  const targetStatus = verdict.verdict === REVIEW_VERDICT.escalated ? TASK_STATUS.blocked : TASK_STATUS.completed;
  const event = await appendReviewTerminalEvent(dependencies, {
    mode: "reconcile",
    source: input.source,
    task,
    verdict,
  });
  if (!event) {
    throw new PermanentError(
      "Review reconciliation could not append a terminal event for a non-terminal review task.",
      500,
      {
        task_id: task.taskId,
        verdict: verdict.verdict,
      },
    );
  }
  return {
    action: targetStatus,
    event,
    latestReviewVerdict: verdict,
    reason:
      targetStatus === "completed"
        ? "review_verdict_reconciled_to_completion"
        : "review_verdict_reconciled_to_blocker",
    reviewFor: task.reviewFor,
    statusAfter: targetStatus,
    statusBefore: task.status,
    taskId: task.taskId,
  };
}
