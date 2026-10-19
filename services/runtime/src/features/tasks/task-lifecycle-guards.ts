import {
  isRunnableTaskStatus,
  isTaskStatus,
  isTaskStatusRegression,
  IMPLEMENTATION_LINK_TASK_PHASES,
  IMPLEMENTATION_READY_TASK_STATUSES,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_PHASE,
  TASK_STATUS,
  readOptionalString,
  readOptionalStringArray,
} from "@datacore/lifecycle-vocabulary";

import { ConfigurationError, PermanentError } from "../../platform/errors/index.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import { readTaskPhase, type LifecycleStatus, type TaskPhase } from "./parsing.js";
import { findMissingRequiredEvidence, normalizeTaskIdentifier } from "./normalization.js";
import { replayTaskViews, latestTaskReviewVerdict } from "./replay.js";
import { buildTaskLifecycleReadiness } from "./readiness.js";
import type {
  StartTaskInput,
  TaskLifecycleReadiness,
  TaskView,
  TaskWakeReadiness,
  UpdateTaskInput,
} from "./types.js";
import type { TaskGuardContext } from "./task-guard-context.js";
import {
  hasCloseLessonCapture,
  missingEventBackedEvidence,
  missingGraphBackedEvidence,
} from "./task-completion-guards.js";

const IMPLEMENTATION_READY_STATUSES: ReadonlySet<LifecycleStatus> = new Set(
  IMPLEMENTATION_READY_TASK_STATUSES,
);

/**
 * True when a task has moved past the lane the Coordinator poller reads.
 *
 * The poller claims only {created, assigned, rework}, so a task in any other
 * status cannot be claimed by anything. Callers that offer to wake a worker
 * need this: accepting a wake on such a task produces an intent nothing can
 * ever act on, which reads to an operator as a successful dispatch.
 */
export function isPastRunnableLane(status: unknown): boolean {
  return typeof status === "string" && isTaskStatus(status) && !isRunnableTaskStatus(status);
}
const STATUS_REGRESSION_REMEDIATION = {
  action_required:
    "To rework an already-running or terminal task, record task_fail and create a fresh task. "
    + "Once a task reaches in_progress, completed, blocked, or failed, the lifecycle does not "
    + "allow rolling back to created, assigned, or rework — the Coordinator poller filters by "
    + "{created, assigned, rework}, so a stray backward task_update produces a task that no "
    + "worker can claim and no recovery path will pick up.",
  remediation_kind: "use_task_fail_to_reset",
} as const;
const IMPLEMENTATION_LINK_PHASES: ReadonlySet<TaskPhase> = new Set(
  IMPLEMENTATION_LINK_TASK_PHASES,
);
const IMPLEMENTATION_DECISION_READINESS_REMEDIATION = {
  action_required:
    "Link implementation work to prior design or decision evidence before making it runnable.",
  allowed_shape: {
    context: {
      decision_ref: "event_id or accepted decision identifier",
      depends_on: ["design-or-decision-task-id"],
      parent_task_id: "design-or-decision-task-id",
      phase: "implementation",
    },
  },
  example: {
    log_event: {
      context: {
        phase: "decision",
        task_id: "task-needing-implementation",
      },
      content: "Decision: proceed with the implementation approach.",
      project: "your-project",
      source: "operator",
      type: "decision",
    },
    start_task: {
      context: {
        decision_ref: "decision-event-id",
        phase: "implementation",
      },
      project: "your-project",
      source: "operator",
      status: "in_progress",
      task_id: "task-needing-implementation",
    },
  },
  remediation_kind: "decision_readiness_required",
} as const;

async function tryReadTask(
  context: TaskGuardContext,
  project: string | undefined,
  taskId: string,
): Promise<TaskView | undefined> {
  try {
    return await context.readExistingTask(project, normalizeTaskIdentifier(taskId));
  } catch (error) {
    if (error instanceof PermanentError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
}
async function hasImplementationReadinessLink(
  context: TaskGuardContext,
  input: {
    readonly decisionRef?: string;
    readonly dependsOn?: readonly string[];
    readonly parentTaskId?: string;
    readonly project?: string;
  },
): Promise<boolean> {
  if (input.decisionRef) {
    return true;
  }

  const linkedTaskIds = new Set<string>();
  if (input.parentTaskId) {
    linkedTaskIds.add(normalizeTaskIdentifier(input.parentTaskId));
  }
  for (const taskId of input.dependsOn ?? []) {
    linkedTaskIds.add(normalizeTaskIdentifier(taskId));
  }

  for (const linkedTaskId of linkedTaskIds) {
    const linkedTask = await tryReadTask(context, input.project, linkedTaskId);
    if (linkedTask?.phase && IMPLEMENTATION_LINK_PHASES.has(linkedTask.phase)) {
      return true;
    }
  }

  return false;
}

/**
 * A review task may only become `completed` once a review verdict exists.
 *
 * record_review_verdict + reconcileReviewTask is the way a review finishes, and
 * it completes a review only after a verdict is recorded. Nothing stopped a
 * direct update_task(status: completed) instead: codex-review@gpt-5.6-terra
 * closed azure-smoke-e2e-loop-4-review-11 that way with no verdict (2026-09-24).
 * The review counted as finished, settled nothing, and the auto-dispatcher
 * created another.
 *
 * The phase is taken from the task as it already exists, not only from the
 * write: terra's completion also set `phase: "close"`, so a guard reading the
 * written phase alone would have been sidestepped by relabelling.
 */
export function assertReviewCompletionHasVerdict(
  input: UpdateTaskInput,
  newStatus: LifecycleStatus,
  history?: readonly StoredEvent[],
): void {
  if (newStatus !== TASK_STATUS.completed || !history || history.length === 0) {
    return;
  }
  const existingPhase = replayTaskViews(history)[0]?.phase;
  const writtenPhase = readTaskPhase(input.context?.phase) ?? readTaskPhase(input.phase);
  if (existingPhase !== "review" && writtenPhase !== "review") {
    return;
  }
  if (latestTaskReviewVerdict(history) !== undefined) {
    return;
  }
  throw new ConfigurationError(
    "A review task cannot be completed without a review verdict.",
    422,
    {
      parameter: "context.status",
      readiness_blocker: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict,
      remediation: {
        action_required:
          "Call record_review_verdict with task_id, verdict (approved, rework_requested or escalated), content and evidence. The review is completed from the verdict.",
        remediation_kind: "record_review_verdict_required",
      },
      task_id: normalizeTaskIdentifier(input.taskId),
    },
  );
}

/**
 * Reject status changes from a completed, blocked, failed, or in-progress task
 * back to the runnable lane. This guard runs at both task-service and storage
 * entrypoints so direct event writes cannot strand work outside Coordinator's
 * claimable statuses.
 */
export function assertNoStatusRegression(
  taskId: string,
  newStatus: LifecycleStatus,
  existingTask?: TaskView,
): void {
  if (!existingTask) {
    return;
  }
  if (!isTaskStatusRegression(existingTask.status, newStatus)) {
    return;
  }
  throw new ConfigurationError(
    "Task status cannot regress from "
    + `${existingTask.status} back to ${newStatus}.`,
    422,
    {
      parameter: "context.status",
      current_status: existingTask.status,
      requested_status: newStatus,
      remediation: STATUS_REGRESSION_REMEDIATION,
      task_id: normalizeTaskIdentifier(taskId),
    },
  );
}

export async function assertImplementationReadiness(
  context: TaskGuardContext,
  input: StartTaskInput | UpdateTaskInput,
  status: LifecycleStatus,
  existingTask?: TaskView,
): Promise<void> {
  if (!IMPLEMENTATION_READY_STATUSES.has(status)) {
    return;
  }

  // input.phase too: start_task and update_task take a top-level phase that
  // buildTaskContext promotes into the stored context only after this guard
  // runs, so reading context.phase alone let a top-level implementation
  // phase skip the readiness link (found 2026-09-24, Stage 2).
  const phase =
    readTaskPhase(input.context?.phase) ?? readTaskPhase(input.phase) ?? existingTask?.phase;
  if (phase !== TASK_PHASE.implementation) {
    return;
  }

  const decisionRef = readOptionalString(input.context?.decision_ref) ?? existingTask?.decisionRef;
  const parentTaskId = readOptionalString(input.context?.parent_task_id) ?? existingTask?.parentTaskId;
  const dependsOn = [
    ...(existingTask?.dependsOn ?? []),
    ...readOptionalStringArray(input.context?.depends_on),
  ];
  const hasReadiness = await hasImplementationReadinessLink(context, {
    decisionRef,
    dependsOn,
    parentTaskId,
    project: input.project,
  });
  if (hasReadiness) {
    return;
  }

  throw new ConfigurationError(
    "Implementation tasks cannot become runnable until they link to prior design or decision work.",
    422,
    {
      parameter: "context",
      phase,
      remediation: IMPLEMENTATION_DECISION_READINESS_REMEDIATION,
      status,
      task_id: input.taskId,
    },
  );
}
export async function buildLifecycleReadiness(
  context: TaskGuardContext,
  task: TaskView,
  history: readonly StoredEvent[],
  wakeReadiness: TaskWakeReadiness,
): Promise<TaskLifecycleReadiness> {
  return buildTaskLifecycleReadiness({
    findMissingRequiredEvidence: (events: readonly StoredEvent[]) => findMissingRequiredEvidence(events),
    findMissingGraphBackedEvidence: async (events: readonly StoredEvent[]) =>
      await missingGraphBackedEvidence({
        context,
        events,
        project: task.project,
        taskId: task.taskId,
      }),
    findMissingEventBackedEvidence: async (events: readonly StoredEvent[]) =>
      await missingEventBackedEvidence({
        context,
        events,
        project: task.project,
        taskId: task.taskId,
      }),
    hasCloseLessonCapture: async (candidateTask: TaskView) =>
      await hasCloseLessonCapture(context, candidateTask.project, candidateTask.taskId),
    hasImplementationReadinessLink: async (candidateTask: TaskView) =>
      await hasImplementationReadinessLink(context, {
        decisionRef: candidateTask.decisionRef,
        dependsOn: candidateTask.dependsOn,
        parentTaskId: candidateTask.parentTaskId,
        project: candidateTask.project,
      }),
    hasLatestReviewVerdict: latestTaskReviewVerdict(history) !== undefined,
    history,
    task,
    wakeReadiness,
  });
}
