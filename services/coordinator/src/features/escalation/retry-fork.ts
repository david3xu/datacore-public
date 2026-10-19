import { readContextString, TASK_STATUS } from "@datacore/lifecycle-vocabulary";

import type { RuntimeClient, RuntimeTask } from "../../runtime/client.js";

/**
 * Retry a task by forking a fresh one instead of moving the original back into
 * the runnable lane.
 *
 * Every Coordinator recovery path used to requeue in place: the escalation
 * watchdog moved blocked -> rework, the recovery watchdog blocked -> assigned,
 * the worker-session watchdog in_progress -> rework. The Runtime's
 * status-regression guard refuses all three, so none of them worked against a
 * real Runtime; they passed only because the test-support mock did not enforce
 * the guard (found 2026-09-24). Operator decision: retries fork, the same model
 * as review verdicts.
 *
 * Three safeguards, each of which a naive fork would miss:
 *
 * 1. The original moves to `failed` ("superseded by <retry>"). Left `blocked`,
 *    it would be picked up and forked again on the next watchdog tick.
 * 2. Every fork records its root task and attempt number. Counting attempts per
 *    task id would restart at 1 on each fork and make the chain unbounded, and
 *    counting from a window of recent project events undercounts once the
 *    project is busy.
 * 3. The fork carries the original's lifecycle context (decision link, required
 *    evidence, workspace intent, review/rework links), so dispatch
 *    preconditions and completion gates apply to the retry exactly as they did
 *    to the original.
 */

/** Start-context keys a retry inherits from the task it replaces. */
export const RETRY_INHERITED_CONTEXT_KEYS = Object.freeze([
  "decision_ref",
  "depends_on",
  "executor_profile_id",
  "metadata",
  "parent_task_id",
  "required_evidence",
  "review_for",
  "rework_of",
  "workspace_intent",
] as const);

export interface RetryLineage {
  /** Number of retries this task already is (0 for an original task). */
  readonly attempt: number;
  /** The first task in the chain; every retry id is derived from it. */
  readonly rootTaskId: string;
}

function startContextOf(task: RuntimeTask): Record<string, unknown> {
  const start = task.events.find((event) => event.type === "task_start");
  return start?.context ?? {};
}

export function retryLineageOf(task: RuntimeTask): RetryLineage {
  const context = startContextOf(task);
  const root = readContextString(context, "retry_root") ?? task.task_id;
  const attempt = typeof context.retry_attempt === "number" && Number.isInteger(context.retry_attempt)
    && context.retry_attempt > 0
    ? context.retry_attempt
    : 0;
  return { attempt, rootTaskId: root };
}

export function retryTaskIdFor(rootTaskId: string, attempt: number): string {
  return `${rootTaskId}-retry-${attempt}`;
}

export interface ForkRetryInput {
  readonly assignedTo?: string;
  /** Recovery-specific context for the retry (for example task_complexity). */
  readonly extraContext?: Record<string, unknown>;
  readonly original: RuntimeTask;
  readonly reason: string;
  readonly source: string;
}

export interface ForkedRetry {
  readonly attempt: number;
  readonly retryTaskId: string;
  readonly rootTaskId: string;
}

/**
 * The next attempt number for `task`, or undefined when `maxAttempts` retries
 * already exist in its chain -- the caller then leaves the task for a human.
 */
export function nextRetryAttempt(task: RuntimeTask, maxAttempts: number): number | undefined {
  const next = retryLineageOf(task).attempt + 1;
  return next > maxAttempts ? undefined : next;
}

export async function forkRetryTask(
  client: Pick<RuntimeClient, "startTask" | "updateTask">,
  input: ForkRetryInput,
  attempt: number,
): Promise<ForkedRetry> {
  const { rootTaskId } = retryLineageOf(input.original);
  const retryTaskId = retryTaskIdFor(rootTaskId, attempt);
  const startContext = startContextOf(input.original);

  const inherited: Record<string, unknown> = {};
  for (const key of RETRY_INHERITED_CONTEXT_KEYS) {
    if (startContext[key] !== undefined) {
      inherited[key] = startContext[key];
    }
  }

  // Fork first: if this fails the original stays where it is and the next
  // tick tries again. The id is deterministic, so a retry after a partial
  // failure re-issues the same fork rather than creating a second one.
  await client.startTask({
    ...(input.assignedTo ? { assignedTo: input.assignedTo } : {}),
    context: {
      ...inherited,
      ...(input.extraContext ?? {}),
      ...(input.original.phase ? { phase: input.original.phase } : {}),
      retry_attempt: attempt,
      retry_of: input.original.task_id,
      retry_reason: input.reason,
      retry_root: rootTaskId,
    },
    project: input.original.project,
    source: input.source,
    status: TASK_STATUS.created,
    summary: input.original.summary,
    taskId: retryTaskId,
    ...(input.original.task_type ? { taskType: input.original.task_type } : {}),
  });

  // Then retire the original so it is not forked again. `failed` is outside
  // the runnable lane, so the status-regression guard allows it.
  await client.updateTask({
    content: `Superseded by retry ${retryTaskId}: ${input.reason}`,
    context: { superseded_by: retryTaskId },
    project: input.original.project,
    source: input.source,
    status: TASK_STATUS.failed,
    taskId: input.original.task_id,
  });

  return { attempt, retryTaskId, rootTaskId };
}
