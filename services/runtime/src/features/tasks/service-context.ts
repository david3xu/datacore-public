import {
  IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE,
  readContextString,
  readWorkspaceIntent,
  TASK_PHASE,
  TASK_STATUS,
} from "@datacore/lifecycle-vocabulary";

import type { StorageAdapter } from "../../adapters/storage/contract.js";
import {
  DEFAULT_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS,
  DEFAULT_TASK_EVIDENCE_GATE_PROJECTS,
  type RuntimeCurrentSourceConfig,
} from "../../platform/config/index.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import {
  readExistingTask,
  readExistingTaskHistory,
} from "./access.js";
import {
  buildTaskContext,
  normalizeLifecycleStatusInput,
  normalizeTaskIdentifier,
} from "./normalization.js";
import { readReviewVerdict } from "./parsing.js";
import { replayTaskViews } from "./replay.js";
import {
  assertImplementationReadiness,
  assertNoStatusRegression,
  assertReviewCompletionHasVerdict,
} from "./task-lifecycle-guards.js";
import {
  assertCloseLessonCapture,
  assertCompletionEvidence,
  assertRuntimeCurrentSourceCloseout,
} from "./task-completion-guards.js";
import type { TaskGuardContext } from "./task-guard-context.js";
import type {
  StartTaskInput,
  TasksResponse,
  UpdateTaskInput,
} from "./types.js";

type TasksAccessContext = {
  readonly eventStore: StorageAdapter;
  listTasks(input: {
    readonly limit?: number;
    readonly project?: string;
    readonly status?: string;
    readonly taskId?: string;
    readonly taskType?: string;
  }): Promise<TasksResponse>;
}

export function createTasksAccessContext(
  eventStore: StorageAdapter,
  listTasks: TasksAccessContext["listTasks"],
): TasksAccessContext {
  return {
    eventStore,
    listTasks,
  };
}

export function createTasksGuardContext(
  accessContext: TasksAccessContext,
  completionEvidenceGateProjects: readonly string[] = DEFAULT_TASK_EVIDENCE_GATE_PROJECTS,
  runtimeCurrentSourceGateProjects: readonly string[] = DEFAULT_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS,
  runtimeCurrentSource: RuntimeCurrentSourceConfig = {
    diagnostic: "Runtime current-source status was not configured.",
    status: "unknown",
    version: "0.0.0-unknown",
  },
): TaskGuardContext {
  return {
    completionEvidenceGateProjects: new Set(completionEvidenceGateProjects),
    eventStore: accessContext.eventStore,
    runtimeCurrentSource,
    runtimeCurrentSourceGateProjects: new Set(runtimeCurrentSourceGateProjects),
    readExistingTask: async (project: string | undefined, taskId: string) =>
      await readExistingTask(accessContext, project, taskId),
    readExistingTaskHistory: async (project: string | undefined, taskId: string) =>
      await readExistingTaskHistory(accessContext, project, taskId),
  };
}

export async function prepareTaskStartEvent(
  guardContext: TaskGuardContext,
  input: StartTaskInput,
): Promise<{
  readonly content: string;
  readonly context: Record<string, unknown>;
  readonly project: string | undefined;
  readonly source: string;
  readonly type: "task_start";
}> {
  const startStatus = input.status
    ? normalizeLifecycleStatusInput(input.status)
    : TASK_STATUS.created;
  // A task_start for an id that already exists used to be accepted and, on
  // replay, overwrite the task's status: the review auto-dispatcher re-issued
  // task_start for a completed review and reset it to `created`, re-dispatching
  // it on every cycle (azure-smoke-e2e-loop-4-review-11, 2026-09-24). The
  // status-regression guard only ran on update_task. Run the same rule here.
  //
  // Not a blanket refusal of existing ids: legacy start_task clients (see
  // admin/migration/legacy-bridge.ts) call start_task on an existing task to
  // mean "I am starting it" -- created -> in_progress is a forward move and
  // stays allowed. Only moving a task that is in_progress, completed, failed
  // or blocked back into the runnable lane is refused.
  // Only when a project is named: without one there is no single task to look
  // up, and resolving the project scope here would pre-empt the envelope's own
  // `Field "project" is required.` error with a differently worded one.
  const priorEvents = input.project === undefined
    ? []
    : await guardContext.readExistingTaskHistory(
      input.project,
      normalizeTaskIdentifier(input.taskId),
    );
  const existingTask = priorEvents.length > 0 ? replayTaskViews(priorEvents)[0] : undefined;
  assertNoStatusRegression(input.taskId, startStatus, existingTask);
  await assertImplementationReadiness(guardContext, input, startStatus);

  const context = buildTaskContext(input, startStatus, input.summary);
  // Wave-1 Gap 3 (decision 019ebc38-0e68): materialize the
  // implementation-discipline required_evidence default into the
  // task_start context when the caller supplied none. Keyed on the
  // BUILT context's phase — the exact value the event stores — so the
  // default can never disagree with the persisted record. Only an
  // ABSENT required_evidence key triggers it: an explicit empty array
  // is a recorded opt-out, an explicit list is authoritative.
  // Applies at creation only (never updates); legacy-import replays
  // historical events untouched; enforcement scope is unchanged
  // (assertCompletionEvidence gates on completionEvidenceGateProjects).
  if (
    context.phase === TASK_PHASE.implementation &&
    input.context?.required_evidence === undefined &&
    readWorkspaceIntent(context.workspace_intent)?.kind !== "scratch_artifact"
  ) {
    context.required_evidence = [...IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE];
  }

  return {
    content: input.summary,
    context,
    project: input.project,
    source: input.source,
    type: "task_start",
  };
}

export async function prepareTaskUpdateEvent(
  guardContext: TaskGuardContext,
  input: UpdateTaskInput,
): Promise<{
  readonly content: string;
  readonly context: Record<string, unknown>;
  readonly project: string | undefined;
  readonly source: string;
  readonly type: "task_complete" | "task_block" | "task_fail" | "task_update";
}> {
  const status = normalizeLifecycleStatusInput(input.status);
  const normalizedTaskId = normalizeTaskIdentifier(input.taskId);
  if (input.context?.review_verdict !== undefined) {
    throw new ConfigurationError(
      "Review verdicts must be recorded with record_review_verdict, not update_task.",
      422,
      {
        parameter: "context.review_verdict",
        remediation: {
          action_required:
            "Call record_review_verdict with task_id, verdict, content, and evidence for review-phase verdicts.",
          remediation_kind: "record_review_verdict_required",
        },
        task_id: normalizedTaskId,
        value: input.context.review_verdict,
        ...(readReviewVerdict(input.context.review_verdict)
          ? { verdict: input.context.review_verdict }
          : {}),
      },
    );
  }
  const existingTask =
    status === TASK_STATUS.created ||
    status === TASK_STATUS.assigned ||
    status === TASK_STATUS.inProgress ||
    status === TASK_STATUS.rework
      ? await guardContext.readExistingTask(input.project, normalizedTaskId)
      : undefined;
  assertNoStatusRegression(input.taskId, status, existingTask);
  await assertImplementationReadiness(guardContext, input, status, existingTask);
  const completionEvents =
    status === TASK_STATUS.completed
      ? await guardContext.readExistingTaskHistory(input.project, normalizedTaskId)
      : undefined;
  await assertCompletionEvidence(guardContext, input, status, completionEvents);
  assertReviewCompletionHasVerdict(input, status, completionEvents);
  await assertRuntimeCurrentSourceCloseout(guardContext, input, status);
  await assertCloseLessonCapture(guardContext, input, status, completionEvents);
  const eventType =
    status === TASK_STATUS.completed
      ? "task_complete"
      : status === TASK_STATUS.blocked
        ? "task_block"
        : status === TASK_STATUS.failed
          ? "task_fail"
          : "task_update";

  return {
    content: input.content,
    context: buildTaskContext(input, status, input.content),
    project: input.project,
    source: input.source,
    type: eventType,
  };
}

/**
 * Run the task write guards on a task lifecycle event that an external caller
 * sent through a generic append surface (log_event, POST /api/v1/events).
 *
 * The event is mapped onto the input start_task or update_task would build,
 * and passed through the same prepare functions those tools use; the prepared
 * event is discarded, only the refusals matter. A task_review_verdict gets
 * the check record_review_verdict applies. Anything else, and a task_update
 * that names no status (which changes no status), passes through.
 */
export async function assertExternalTaskEventAllowed(
  guardContext: TaskGuardContext,
  event: StoredEvent,
): Promise<void> {
  const context = (event.context ?? {}) as Record<string, unknown>;
  const taskId = readContextString(context, "task_id");
  if (!taskId) {
    return;
  }
  const base = {
    assignedTo: readContextString(context, "assigned_to"),
    context: event.context,
    phase: readContextString(context, "phase"),
    project: event.project,
    source: event.source,
    taskId,
    taskType: readContextString(context, "task_type"),
  };
  const status = readContextString(context, "status");

  switch (event.type) {
    case "task_start":
      await prepareTaskStartEvent(guardContext, {
        ...base,
        status,
        summary: readContextString(context, "summary") ?? event.content,
      });
      return;
    case "task_update":
      if (!status) {
        return;
      }
      await prepareTaskUpdateEvent(guardContext, { ...base, content: event.content, status });
      return;
    case "task_complete":
    case "task_block":
    case "task_fail": {
      const impliedStatus =
        event.type === "task_complete"
          ? TASK_STATUS.completed
          : event.type === "task_block"
            ? TASK_STATUS.blocked
            : TASK_STATUS.failed;
      if (status !== undefined && status !== impliedStatus) {
        throw new ConfigurationError(
          "Task lifecycle event status must match its event type.",
          422,
          {
            event_type: event.type,
            expected_status: impliedStatus,
            parameter: "context.status",
            status,
          },
        );
      }
      await prepareTaskUpdateEvent(guardContext, {
        ...base,
        content: event.content,
        status: impliedStatus,
      });
      return;
    }
    case "task_review_verdict": {
      const existingTask = await guardContext.readExistingTask(
        event.project,
        normalizeTaskIdentifier(taskId),
      );
      if (existingTask.phase !== TASK_PHASE.review || !existingTask.reviewFor) {
        throw new ConfigurationError(
          "Review verdicts can only be recorded against review-phase tasks.",
          422,
          {
            parameter: "task_id",
            phase: existingTask.phase,
            task_id: existingTask.taskId,
          },
        );
      }
      return;
    }
    default:
      return;
  }
}
