import {
  isTaskPhase,
  isTaskLinkedContext,
  isTaskStatus,
  isTaskStatusRegression,
  IMPLEMENTATION_LINK_TASK_PHASES,
  IMPLEMENTATION_READY_TASK_STATUSES,
  TASK_PHASE,
  TASK_STATUS,
  readOptionalString,
  readOptionalStringArray,
} from "@datacore/lifecycle-vocabulary";
import { RUNTIME_EVENT_SCHEMA_ASSETS } from "@datacore/runtime-contracts/event-schemas";

import { errorResponse } from "../helpers.ts";
import type { MockRuntimeStore } from "../store/runtime-store.ts";
import type { TaskRecord } from "../types.ts";

// Mirrors assertNoStatusRegression in Runtime.
export function statusRegressionResponse(from: string, to: string): Response | undefined {
  if (isTaskStatus(from) && isTaskStatus(to) && isTaskStatusRegression(from, to)) {
    return errorResponse(422, `Task status cannot regress from ${from} back to ${to}.`);
  }
  return undefined;
}

const IMPLEMENTATION_READY_STATUSES: ReadonlySet<string> = new Set(
  IMPLEMENTATION_READY_TASK_STATUSES,
);
const IMPLEMENTATION_LINK_PHASES: ReadonlySet<string> = new Set(
  IMPLEMENTATION_LINK_TASK_PHASES,
);
const TASK_CONTEXT_KEYS = new Set(
  Object.keys(RUNTIME_EVENT_SCHEMA_ASSETS["event-schemas/_task-context.json"].properties),
);

function latestTaskContextValue(task: TaskRecord | undefined, key: string): unknown {
  if (!task) {
    return undefined;
  }
  for (let index = task.events.length - 1; index >= 0; index -= 1) {
    const value = task.events[index]?.context?.[key];
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

// Mirrors assertImplementationReadiness in Runtime.
export function implementationReadinessResponse(input: {
  readonly existing: TaskRecord | undefined;
  readonly inputContext: Record<string, unknown> | undefined;
  readonly phase: string | undefined;
  readonly project: string;
  readonly status: string;
  readonly store: MockRuntimeStore;
}): Response | undefined {
  if (!IMPLEMENTATION_READY_STATUSES.has(input.status)) {
    return undefined;
  }
  if ((input.phase ?? input.existing?.phase) !== TASK_PHASE.implementation) {
    return undefined;
  }
  const decisionRef =
    readOptionalString(input.inputContext?.decision_ref) ??
    readOptionalString(latestTaskContextValue(input.existing, "decision_ref"));
  if (decisionRef) {
    return undefined;
  }
  const linkedTaskIds = new Set<string>([
    ...readOptionalStringArray(latestTaskContextValue(input.existing, "depends_on")),
    ...readOptionalStringArray(input.inputContext?.depends_on),
  ]);
  const parentTaskId =
    readOptionalString(input.inputContext?.parent_task_id) ??
    readOptionalString(latestTaskContextValue(input.existing, "parent_task_id"));
  if (parentTaskId) {
    linkedTaskIds.add(parentTaskId);
  }
  for (const linkedTaskId of linkedTaskIds) {
    const linked = input.store.tasks.get(input.store.taskKey(input.project, linkedTaskId));
    if (linked?.phase && IMPLEMENTATION_LINK_PHASES.has(linked.phase)) {
      return undefined;
    }
  }
  return errorResponse(
    422,
    "Implementation tasks cannot become runnable until they link to prior design or decision work.",
  );
}

export function requiredPhaseContextResponse(
  phase: string | undefined,
  context: Record<string, unknown> | undefined,
): Response | undefined {
  const field = phase === TASK_PHASE.review ? "review_for" : phase === TASK_PHASE.rework ? "rework_of" : undefined;
  return field && !readOptionalString(context?.[field])
    ? errorResponse(422, `must have required property '${field}'`)
    : undefined;
}

export function unknownTaskContextKeyResponse(
  context: Record<string, unknown> | undefined,
): Response | undefined {
  const key = context && Object.keys(context).find((candidate) => !TASK_CONTEXT_KEYS.has(candidate));
  return key === undefined
    ? undefined
    : errorResponse(422, `Field "context.${key}" is not allowed.`);
}

// Mirrors assertReviewCompletionHasVerdict in Runtime.
export function reviewCompletionResponse(input: {
  readonly project: string;
  readonly status: string;
  readonly store: MockRuntimeStore;
  readonly task: TaskRecord;
  readonly guardPhase: string | undefined;
}): Response | undefined {
  if (input.status !== TASK_STATUS.completed) {
    return undefined;
  }
  if (input.task.phase !== TASK_PHASE.review && input.guardPhase !== TASK_PHASE.review) {
    return undefined;
  }
  const hasVerdict = input.store.events.some(
    (event) =>
      event.project === input.project &&
      event.type === "task_review_verdict" &&
      readOptionalString(event.context?.task_id) === input.task.task_id,
  );
  return hasVerdict
    ? undefined
    : errorResponse(422, "A review task cannot be completed without a review verdict.");
}

// Mirrors assertRuntimeCurrentSourceCloseout in Runtime. The mock keeps this
// gate opt-in per server so existing local test runtimes retain their current
// behavior; callers that model a configured Runtime must pass its gate scope.
export function runtimeCurrentSourceResponse(input: {
  readonly project: string;
  readonly status: string;
  readonly store: MockRuntimeStore;
}): Response | undefined {
  if (input.status !== TASK_STATUS.completed) return undefined;
  const gateProjects = input.store.runtimeCurrentSourceGateProjects;
  if (!gateProjects.has("*") && !gateProjects.has(input.project)) return undefined;
  if (input.store.runtimeCurrentSource.status === "current-source") return undefined;
  return errorResponse(
    422,
    "Task cannot be completed until the Runtime reports it is running current source.",
  );
}

// Mirrors assertCloseLessonCapture in Runtime.
export function closeLessonResponse(input: {
  readonly contextPhase: unknown;
  readonly inputPhase: unknown;
  readonly project: string;
  readonly status: string;
  readonly store: MockRuntimeStore;
  readonly task: TaskRecord;
}): Response | undefined {
  if (input.status !== TASK_STATUS.completed) return undefined;
  const phase =
    [input.contextPhase, input.inputPhase]
      .map(readOptionalString)
      .find((candidate) => candidate !== undefined && isTaskPhase(candidate)) ??
    (input.task.phase && isTaskPhase(input.task.phase) ? input.task.phase : undefined);
  if (phase !== TASK_PHASE.close) return undefined;

  const hasLesson = input.store.events.some(
    (event) =>
      event.project === input.project &&
      event.type === "lesson" &&
      isTaskLinkedContext(event.context, input.task.task_id),
  );
  return hasLesson
    ? undefined
    : errorResponse(422, "Close tasks cannot be completed until a lesson event links to the task.");
}
