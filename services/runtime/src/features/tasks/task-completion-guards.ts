import {
  EVENT_BACKED_TASK_EVIDENCE_TYPES as EVENT_BACKED_EVIDENCE_TYPES,
  GRAPH_BACKED_TASK_EVIDENCE_TYPES as GRAPH_BACKED_EVIDENCE_TYPES,
  STRUCTURED_TASK_GATE_CONTEXT_KEYS as STRUCTURED_GATE_EVIDENCE_CONTEXT_KEYS,
  isEventBackedTaskEvidenceKey as isEventBackedEvidenceKey,
  isGraphBackedTaskEvidenceKey as isGraphBackedEvidenceKey,
  isTaskLinkedContext,
  findMissingTaskLinkedEvidence,
  missingStructuredTaskGateEvidence as missingStructuredGateEvidence,
  TASK_EVIDENCE_KEY,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_PHASE,
  TASK_STATUS,
  readOptionalString,
} from "@datacore/lifecycle-vocabulary";

import { ConfigurationError } from "../../platform/errors/index.js";
import type { EventContext, StoredEvent } from "../../platform/events/envelope.js";
import { projectGateIncludes } from "../../platform/config/project-gates.js";
import { LIMIT_MAX } from "../../platform/contracts/bounds.js";
import { resolveProjectScope } from "../shared/query.js";
import { readTaskPhase, type LifecycleStatus, type TaskPhase } from "./parsing.js";
import { findMissingRequiredEvidence, normalizeTaskIdentifier } from "./normalization.js";
import { replayTaskViews } from "./replay.js";
import type { UpdateTaskInput } from "./types.js";
import type { TaskGuardContext } from "./task-guard-context.js";

const RUNTIME_IMAGE_STALE_REMEDIATION = {
  action_required:
    "Deploy the Runtime image built from current source and set DATACORE_RUNTIME_IMAGE to that exact image before completing canary-gated work.",
  allowed_shape: {
    runtime_current_source: {
      image:
        "exampleacr.azurecr.io/datacore-runtime:<runtime-version>-<traceable-source-suffix>",
      status: "current-source",
    },
  },
  example: {
    operator_check:
      "Inspect the active Runtime deployment's image and compare it with DATACORE_RUNTIME_IMAGE.",
    runtime_env: {
      DATACORE_RUNTIME_IMAGE:
        "exampleacr.azurecr.io/datacore-runtime:<runtime-version>-<traceable-source-suffix>",
    },
  },
  remediation_kind: "runtime_image_stale",
} as const;

// Event-backed evidence: satisfied when the key is declared in an evidence
// array AND a Runtime event of an accepted type links to the task, using the
// same task-scoped matching as graph-backed evidence. lesson_ref generalizes
// the close-phase lesson invariant into the required_evidence vocabulary so
// lesson capture is declarable on any task phase (decision 019eb6ed-9525,
// Gap 6 Phase 1). assertCloseLessonCapture remains the structural close-phase
// guard until creation-time defaults guarantee coverage (Gap 3).
type GraphBackedEvidenceKey = keyof typeof GRAPH_BACKED_EVIDENCE_TYPES;
type EventBackedEvidenceKey = keyof typeof EVENT_BACKED_EVIDENCE_TYPES;

function resolveCompletionProject(project: string | undefined): string {
  const normalizedProject = project?.trim();
  if (!normalizedProject) {
    throw new ConfigurationError('"project" is required.', 422, {
      parameter: "project",
    });
  }
  return normalizedProject;
}

function missingEvidenceDetailFields(missingEvidence: readonly string[]) {
  return {
    missing_evidence: missingEvidence,
    parameter: "status",
    readiness_blocker: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence,
  } as const;
}

/**
 * True when any stored event of an accepted type links to the task via
 * isTaskLinkedContext. Single source of truth for "does a task-linked
 * event of this kind exist" — consumed by event-backed required_evidence
 * satisfaction and by the structural close-phase lesson guard.
 */
async function taskScopedEventExists(
  context: TaskGuardContext,
  input: {
    readonly acceptedTypes: readonly string[];
    readonly project: string | undefined;
    readonly taskId: string;
  },
): Promise<boolean> {
  const normalizedTaskId = normalizeTaskIdentifier(input.taskId);
  const projectScope = resolveProjectScope(input.project);
  for (const type of input.acceptedTypes) {
    const events = await context.eventStore.listRecent({
      limit: LIMIT_MAX,
      projects: projectScope.projects,
      type,
    });
    if (events.some((event) => isTaskLinkedContext(event.context, normalizedTaskId))) {
      return true;
    }
  }
  return false;
}

export async function hasCloseLessonCapture(
  context: TaskGuardContext,
  project: string | undefined,
  taskId: string,
): Promise<boolean> {
  return taskScopedEventExists(context, {
    acceptedTypes: EVENT_BACKED_EVIDENCE_TYPES[TASK_EVIDENCE_KEY.lessonRef],
    project,
    taskId,
  });
}

export async function missingGraphBackedEvidence(input: {
  readonly context: TaskGuardContext;
  readonly events: readonly StoredEvent[];
  readonly project: string;
  readonly taskId: string;
  readonly updateContext?: EventContext;
}): Promise<readonly GraphBackedEvidenceKey[]> {
  const graphEventsByType = new Map<string, readonly StoredEvent[]>();
  return findMissingTaskLinkedEvidence({
    evidenceTypes: GRAPH_BACKED_EVIDENCE_TYPES,
    events: input.events,
    hasMatchingEvent: async (acceptedTypes) => {
      for (const type of acceptedTypes) {
        let graphEvents = graphEventsByType.get(type);
        if (!graphEvents) {
          graphEvents = await input.context.eventStore.listRecent({
            limit: LIMIT_MAX,
            projects: [input.project],
            type,
          });
          graphEventsByType.set(type, graphEvents);
        }
        if (graphEvents.some((event) => isTaskLinkedContext(event.context, input.taskId))) {
          return true;
        }
      }
      return false;
    },
    isEvidenceKey: isGraphBackedEvidenceKey,
    additionalContext: input.updateContext,
  });
}

export async function missingEventBackedEvidence(input: {
  readonly context: TaskGuardContext;
  readonly events: readonly StoredEvent[];
  readonly project: string | undefined;
  readonly taskId: string;
  readonly updateContext?: EventContext;
}): Promise<readonly EventBackedEvidenceKey[]> {
  return findMissingTaskLinkedEvidence({
    evidenceTypes: EVENT_BACKED_EVIDENCE_TYPES,
    events: input.events,
    hasMatchingEvent: (acceptedTypes) =>
      taskScopedEventExists(input.context, {
        acceptedTypes,
        project: input.project,
        taskId: input.taskId,
      }),
    isEvidenceKey: isEventBackedEvidenceKey,
    additionalContext: input.updateContext,
  });
}

export async function assertCompletionEvidence(
  context: TaskGuardContext,
  input: UpdateTaskInput,
  status: LifecycleStatus,
  existingEvents?: readonly StoredEvent[],
): Promise<void> {
  if (status !== TASK_STATUS.completed) {
    return;
  }

  const project = resolveCompletionProject(input.project);
  if (!projectGateIncludes(context.completionEvidenceGateProjects, project)) {
    return;
  }

  const taskId = normalizeTaskIdentifier(input.taskId);
  const updateContext = input.context as EventContext | undefined;
  const events =
    existingEvents ??
    await context.readExistingTaskHistory(input.project, taskId);
  const missingEvidence = findMissingRequiredEvidence(events, updateContext);
  if (missingEvidence.length > 0) {
    throw new ConfigurationError(
      "Task cannot be completed until all required_evidence entries are present.",
      422,
      {
        ...missingEvidenceDetailFields(missingEvidence),
        task_id: input.taskId,
      },
    );
  }

  const missingGateEvidence = missingStructuredGateEvidence(events, updateContext);
  if (missingGateEvidence.length > 0) {
    throw new ConfigurationError(
      "Task cannot be completed until structured lifecycle gate evidence includes its matching context object.",
      422,
      {
        accepted_context_keys: Object.fromEntries(
          missingGateEvidence.map((key) => [key, STRUCTURED_GATE_EVIDENCE_CONTEXT_KEYS[key]]),
        ),
        ...missingEvidenceDetailFields(missingGateEvidence),
        task_id: input.taskId,
      },
    );
  }

  const missingGraphEvidence = await missingGraphBackedEvidence({
    context,
    events,
    project,
    taskId,
    updateContext,
  });
  if (missingGraphEvidence.length > 0) {
    throw new ConfigurationError(
      "Task cannot be completed until graph-backed required_evidence entries have matching Runtime graph events.",
      422,
      {
        accepted_graph_event_types: Object.fromEntries(
          missingGraphEvidence.map((key) => [key, GRAPH_BACKED_EVIDENCE_TYPES[key]]),
        ),
        ...missingEvidenceDetailFields(missingGraphEvidence),
        required_graph_scope: {
          project,
          task_id: input.taskId,
        },
        task_id: input.taskId,
      },
    );
  }

  const missingEventEvidence = await missingEventBackedEvidence({
    context,
    events,
    project,
    taskId,
    updateContext,
  });
  if (missingEventEvidence.length === 0) {
    return;
  }

  throw new ConfigurationError(
    "Task cannot be completed until event-backed required_evidence entries have matching task-linked Runtime events.",
    422,
    {
      accepted_event_types: Object.fromEntries(
        missingEventEvidence.map((key) => [key, EVENT_BACKED_EVIDENCE_TYPES[key]]),
      ),
      ...missingEvidenceDetailFields(missingEventEvidence),
      required_event_scope: {
        project,
        task_id: input.taskId,
      },
      task_id: input.taskId,
    },
  );
}

export function assertRuntimeCurrentSourceCloseout(
  context: TaskGuardContext,
  input: { readonly project?: string; readonly taskId?: string },
  status: LifecycleStatus,
): void {
  if (status !== TASK_STATUS.completed) {
    return;
  }

  const project = resolveCompletionProject(input.project);
  if (!projectGateIncludes(context.runtimeCurrentSourceGateProjects, project)) {
    return;
  }

  if (context.runtimeCurrentSource.status === "current-source") {
    return;
  }

  throw new ConfigurationError(
    "Task cannot be completed until the Runtime reports it is running current source.",
    422,
    {
      diagnostic: context.runtimeCurrentSource.diagnostic,
      parameter: "status",
      readiness_blocker: "runtime_current_source_required",
      remediation: RUNTIME_IMAGE_STALE_REMEDIATION,
      runtime_current_source_status: context.runtimeCurrentSource.status,
      runtime_image: context.runtimeCurrentSource.image,
      runtime_version: context.runtimeCurrentSource.version,
      ...(input.taskId ? { task_id: input.taskId } : {}),
    },
  );
}

export async function assertCloseLessonCapture(
  context: TaskGuardContext,
  input: UpdateTaskInput,
  status: LifecycleStatus,
  existingEvents?: readonly StoredEvent[],
): Promise<void> {
  if (status !== TASK_STATUS.completed) {
    return;
  }

  const events =
    existingEvents ??
    await context.readExistingTaskHistory(input.project, normalizeTaskIdentifier(input.taskId));
  const existingTask = replayTaskViews(events)[0];
  // input.phase too, for the same reason as assertImplementationReadiness.
  const phase =
    readTaskPhase(input.context?.phase) ?? readTaskPhase(input.phase) ?? existingTask?.phase;
  if (phase !== TASK_PHASE.close) {
    return;
  }

  if (await hasCloseLessonCapture(context, input.project, input.taskId)) {
    return;
  }

  throw new ConfigurationError(
    "Close tasks cannot be completed until a lesson event links to the task.",
    422,
    {
      parameter: "status",
      phase,
      required_event_type: "lesson",
      task_id: input.taskId,
    },
  );
}
