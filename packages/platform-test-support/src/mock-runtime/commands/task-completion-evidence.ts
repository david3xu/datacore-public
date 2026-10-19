import {
  EVENT_BACKED_TASK_EVIDENCE_TYPES,
  findMissingTaskLinkedEvidence,
  findMissingRequiredTaskEvidence,
  GRAPH_BACKED_TASK_EVIDENCE_TYPES,
  isEventBackedTaskEvidenceKey,
  isGraphBackedTaskEvidenceKey,
  isTaskLinkedContext,
  missingStructuredTaskGateEvidence,
  readOptionalString,
  TASK_STATUS,
  type TaskEvidenceEvent,
} from "@datacore/lifecycle-vocabulary";
import { isTaskScopedWorkflowEventType } from "@datacore/runtime-contracts/event-schemas";

import { errorResponse } from "../helpers.ts";
import type { MockRuntimeStore } from "../store/runtime-store.ts";

function taskHistoryEvents(
  store: MockRuntimeStore,
  project: string,
  taskId: string,
): readonly TaskEvidenceEvent[] {
  return store.events.filter((event) => {
    if (
      event.project !== project ||
      !isTaskScopedWorkflowEventType(event.type)
    ) {
      return false;
    }
    const context = event.context;
    return (
      readOptionalString(context?.task_id) === taskId ||
      (readOptionalString(context?.work_kind) === "task" &&
        readOptionalString(context?.work_id) === taskId)
    );
  });
}

function hasTaskLinkedEvent(
  store: MockRuntimeStore,
  project: string,
  taskId: string,
  acceptedTypes: readonly string[],
): boolean {
  return store.events.some(
    (event) =>
      event.project === project &&
      acceptedTypes.includes(event.type) &&
      isTaskLinkedContext(event.context, taskId),
  );
}

export function completionEvidenceResponse(input: {
  readonly additionalContext: Record<string, unknown> | undefined;
  readonly project: string | undefined;
  readonly status: string;
  readonly store: MockRuntimeStore;
  readonly taskId: string;
}): Response | undefined {
  if (input.status !== TASK_STATUS.completed) {
    return undefined;
  }

  const project = readOptionalString(input.project);
  if (!project) return errorResponse(422, '"project" is required.');
  if (
    !input.store.taskEvidenceGateProjects.has("*") &&
    !input.store.taskEvidenceGateProjects.has(project)
  ) {
    return undefined;
  }

  const events = taskHistoryEvents(input.store, project, input.taskId);
  const missingEvidence = findMissingRequiredTaskEvidence(events, input.additionalContext);
  if (missingEvidence.length > 0) {
    return errorResponse(
      422,
      "Task cannot be completed until all required_evidence entries are present.",
    );
  }

  const missingStructured = missingStructuredTaskGateEvidence(
    events,
    input.additionalContext,
  );
  if (missingStructured.length > 0) {
    return errorResponse(
      422,
      "Task cannot be completed until structured lifecycle gate evidence includes its matching context object.",
    );
  }

  const missingGraphEvidence = findMissingTaskLinkedEvidence({
    additionalContext: input.additionalContext,
    events,
    evidenceTypes: GRAPH_BACKED_TASK_EVIDENCE_TYPES,
    hasMatchingEvent: (acceptedTypes) =>
      hasTaskLinkedEvent(input.store, project, input.taskId, acceptedTypes),
    isEvidenceKey: isGraphBackedTaskEvidenceKey,
  });
  if (missingGraphEvidence.length > 0) {
    return errorResponse(
      422,
      "Task cannot be completed until graph-backed required_evidence entries have matching Runtime graph events.",
    );
  }

  const missingEventEvidence = findMissingTaskLinkedEvidence({
    additionalContext: input.additionalContext,
    events,
    evidenceTypes: EVENT_BACKED_TASK_EVIDENCE_TYPES,
    hasMatchingEvent: (acceptedTypes) =>
      hasTaskLinkedEvent(input.store, project, input.taskId, acceptedTypes),
    isEvidenceKey: isEventBackedTaskEvidenceKey,
  });
  if (missingEventEvidence.length > 0) {
    return errorResponse(
      422,
      "Task cannot be completed until event-backed required_evidence entries have matching task-linked Runtime events.",
    );
  }

  return undefined;
}
