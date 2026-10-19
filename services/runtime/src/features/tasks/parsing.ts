import type { EventContext, StoredEvent } from "../../platform/events/envelope.js";
import {
  isReviewVerdict,
  isTaskAction,
  isTaskPhase,
  isTaskStatus,
  REVIEW_VERDICTS,
  TASK_ACTIONS,
  TASK_PHASES,
  readOptionalString,
  readOptionalStringArray,
  type ReviewVerdict,
  type TaskAction,
  type TaskPhase,
  type TaskStatus,
} from "@datacore/lifecycle-vocabulary";

export type LifecycleStatus = TaskStatus;
export { REVIEW_VERDICTS, TASK_ACTIONS, TASK_PHASES };
export type { ReviewVerdict, TaskAction, TaskPhase };

function readTrimmedEnum<Value extends string>(
  value: unknown,
  isValue: (value: string) => value is Value,
): Value | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();
  return isValue(normalized) ? normalized : undefined;
}

export function readTaskId(context: EventContext | undefined): string | undefined {
  const taskId = readOptionalString(context?.task_id);
  if (taskId) {
    return taskId;
  }

  if (readOptionalString(context?.work_kind) === "task") {
    return readOptionalString(context?.work_id);
  }

  return undefined;
}

export function readLifecycleStatus(value: unknown): LifecycleStatus | undefined {
  return readTrimmedEnum(value, isTaskStatus);
}

export function readTaskAction(value: unknown): TaskAction | undefined {
  return readTrimmedEnum(value, isTaskAction);
}

export function readReviewVerdict(value: unknown): ReviewVerdict | undefined {
  return readTrimmedEnum(value, isReviewVerdict);
}

export function readTaskPhase(value: unknown): TaskPhase | undefined {
  return readTrimmedEnum(value, isTaskPhase);
}


function eventDefaultStatus(type: string): LifecycleStatus {
  switch (type) {
    case "task_start":
      return "created";
    case "task_complete":
      return "completed";
    case "task_block":
      return "blocked";
    case "task_fail":
      return "failed";
    case "task_review_verdict":
    case "task_update":
    default:
      return "in_progress";
  }
}

/**
 * The status an event asserts, in isolation.
 *
 * A `task_update` without an explicit status is a partial edit -- adding a
 * decision_ref, attaching evidence -- not a statement about lifecycle position.
 *
 * Callers that fold events into a task should prefer `resolveEventStatusForFold`,
 * which knows that a status-less `task_update` asserts nothing.
 */
export function resolveEventStatus(event: StoredEvent): LifecycleStatus {
  return readLifecycleStatus(event.context?.status) ?? eventDefaultStatus(event.type);
}

/**
 * The status to apply when folding this event onto a task that already has one.
 *
 * Returns `undefined` when the event asserts nothing, so the fold keeps the
 * status it already had. Every other event type still carries a meaningful
 * default: `task_complete` means completed whether or not it says so.
 */
export function resolveEventStatusForFold(
  event: StoredEvent,
  currentStatus: LifecycleStatus | undefined,
): LifecycleStatus | undefined {
  const explicit = readLifecycleStatus(event.context?.status);
  if (explicit !== undefined) return explicit;
  if (event.type === "task_update" && currentStatus !== undefined) return undefined;
  return eventDefaultStatus(event.type);
}
