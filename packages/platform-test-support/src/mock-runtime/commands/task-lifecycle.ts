import { randomUUID } from "node:crypto";
import {
  IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE,
  readOptionalString,
  readWorkspaceIntent,
  TASK_PHASE,
  TASK_STATUS,
  type TaskStatus,
} from "@datacore/lifecycle-vocabulary";

import {
  errorResponse,
  jsonResponse,
  readJsonObjectBody,
  readOptionalObject,
  readRequiredString,
  taskEventTypeForStatus,
} from "../helpers.ts";
import { MockRuntimeStore } from "../store/runtime-store.ts";
import type { AuthIdentity, TaskHistoryEvent, TaskRecord } from "../types.ts";
import { completionEvidenceResponse } from "./task-completion-evidence.ts";
import {
  closeLessonResponse,
  implementationReadinessResponse,
  requiredPhaseContextResponse,
  reviewCompletionResponse,
  runtimeCurrentSourceResponse,
  statusRegressionResponse,
  unknownTaskContextKeyResponse,
} from "./task-lifecycle-guards.ts";

export async function startTask(
  store: MockRuntimeStore,
  request: Request,
  identity: AuthIdentity,
): Promise<Response> {
  const payload = await readJsonObjectBody(request);
  if (payload instanceof Response) return payload;
  const project = store.getProject(payload, new URL(request.url).searchParams);
  const taskId = readRequiredString(payload.task_id, "task_id");
  const summary = readRequiredString(payload.summary, "summary");
  const source = readRequiredString(payload.source, "source");
  const status = (readOptionalString(payload.status) ?? "created") as TaskStatus;
  const inputContext = readOptionalObject(payload.context);
  const completionProject = readOptionalString(payload.project);
  const eventPhase = readOptionalString(payload.phase) ?? readOptionalString(inputContext?.phase);
  const phase = readOptionalString(inputContext?.phase) ?? readOptionalString(payload.phase);
  const missingPhaseContext = requiredPhaseContextResponse(eventPhase, inputContext);
  if (missingPhaseContext) return missingPhaseContext;
  const reworkOf = readOptionalString(inputContext?.rework_of);
  const existing = store.tasks.get(store.taskKey(project, taskId));
  const regression = existing ? statusRegressionResponse(existing.status, status) : undefined;
  if (regression) {
    return regression;
  }
  const unready = implementationReadinessResponse({ existing, inputContext, phase, project, status, store });
  if (unready) {
    return unready;
  }
  const unknownContextKey = unknownTaskContextKeyResponse(inputContext);
  if (unknownContextKey) return unknownContextKey;
  const timestamp = store.nextTimestamp();
  const assignedTo = readOptionalString(payload.assigned_to);
  const reviewFor = readOptionalString(inputContext?.review_for);
  const taskType = readOptionalString(payload.task_type);

  const context: Record<string, unknown> = {
    ...(inputContext ?? {}),
    status,
    summary,
    task_id: taskId,
    authenticated_agent_id: identity.authenticatedAgentId,
  };
  if (identity.forwardedAgentId) context.forwarded_agent_id = identity.forwardedAgentId;
  if (assignedTo) context.assigned_to = assignedTo;
  if (eventPhase) context.phase = eventPhase;
  if (reviewFor) context.review_for = reviewFor;
  if (reworkOf) context.rework_of = reworkOf;
  if (taskType) context.task_type = taskType;
  if (
    eventPhase === TASK_PHASE.implementation &&
    inputContext?.required_evidence === undefined &&
    readWorkspaceIntent(context.workspace_intent)?.kind !== "scratch_artifact"
  ) {
    context.required_evidence = [...IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE];
  }

  const task: TaskRecord = {
    assigned_to: assignedTo,
    created_at: timestamp,
    events: [],
    phase: eventPhase,
    project,
    review_for: reviewFor,
    rework_of: reworkOf,
    status,
    summary,
    task_id: taskId,
    task_type: taskType,
    updated_at: timestamp,
  };

  const taskEvent: TaskHistoryEvent = {
    content: summary,
    context,
    event_id: randomUUID(),
    source,
    status,
    timestamp,
    type: "task_start",
  };
  task.events.push(taskEvent);
  const missingEvidence = completionEvidenceResponse({
    additionalContext: context,
    project: completionProject,
    status,
    store,
    taskId,
  });
  if (missingEvidence) return missingEvidence;
  store.tasks.set(store.taskKey(project, taskId), task);

  const eventRecord = {
    content: summary,
    context,
    event_id: taskEvent.event_id,
    project,
    source,
    timestamp,
    type: "task_start",
  };
  store.events.push(eventRecord);
  return jsonResponse(eventRecord, 201);
}

export async function updateTask(
  store: MockRuntimeStore,
  request: Request,
  taskId: string,
  identity: AuthIdentity,
): Promise<Response> {
  const payload = await readJsonObjectBody(request);
  if (payload instanceof Response) return payload;
  const project = store.getProject(payload, new URL(request.url).searchParams);
  const content = readRequiredString(payload.content, "content");
  const source = readRequiredString(payload.source, "source");
  const status = readRequiredString(payload.status, "status") as TaskStatus;
  const completionProject = readOptionalString(payload.project);
  if (status === TASK_STATUS.completed && !completionProject) {
    return errorResponse(422, '"project" is required.');
  }
  const task = store.tasks.get(store.taskKey(project, taskId));
  if (!task) {
    return errorResponse(404, "Task not found.");
  }
  const inputContext = readOptionalObject(payload.context);
  const eventPhase = readOptionalString(payload.phase) ?? readOptionalString(inputContext?.phase);
  const missingPhaseContext = requiredPhaseContextResponse(eventPhase, inputContext);
  if (missingPhaseContext) return missingPhaseContext;
  if (inputContext?.review_verdict !== undefined) {
    return errorResponse(
      422,
      "Review verdicts must be recorded with record_review_verdict, not update_task.",
    );
  }
  const assignedTo = readOptionalString(payload.assigned_to);
  const phase = readOptionalString(inputContext?.phase) ?? readOptionalString(payload.phase);
  const reviewFor = readOptionalString(inputContext?.review_for);
  const reworkOf = readOptionalString(inputContext?.rework_of);
  const taskType = readOptionalString(payload.task_type);
  const regression = statusRegressionResponse(task.status, status);
  if (regression) {
    return regression;
  }
  const unready = implementationReadinessResponse({
    existing: task,
    inputContext,
    phase,
    project,
    status,
    store,
  });
  if (unready) {
    return unready;
  }
  const missingEvidence = completionEvidenceResponse({
    additionalContext: inputContext,
    project: completionProject,
    status,
    store,
    taskId,
  });
  if (missingEvidence) return missingEvidence;
  const unverdicted = reviewCompletionResponse({ project, status, store, task, guardPhase: phase });
  if (unverdicted) {
    return unverdicted;
  }
  const staleRuntime = runtimeCurrentSourceResponse({ project, status, store });
  if (staleRuntime) {
    return staleRuntime;
  }
  const missingLesson = closeLessonResponse({
    contextPhase: inputContext?.phase,
    inputPhase: payload.phase,
    project,
    status,
    store,
    task,
  });
  if (missingLesson) {
    return missingLesson;
  }
  const unknownContextKey = unknownTaskContextKeyResponse(inputContext);
  if (unknownContextKey) return unknownContextKey;
  if (assignedTo !== undefined) {
    task.assigned_to = assignedTo;
  }
  if (eventPhase !== undefined) {
    task.phase = eventPhase;
  }
  if (reviewFor !== undefined) {
    task.review_for = reviewFor;
  }
  if (reworkOf !== undefined) {
    task.rework_of = reworkOf;
  }
  if (taskType !== undefined) {
    task.task_type = taskType;
  }

  const storedEvent = store.appendTaskEvent(task, {
    content,
    context: inputContext,
    source,
    status,
    type: taskEventTypeForStatus(status),
  });

  storedEvent.context = {
    ...(storedEvent.context ?? {}),
    authenticated_agent_id: identity.authenticatedAgentId,
    ...(identity.forwardedAgentId ? { forwarded_agent_id: identity.forwardedAgentId } : {}),
  };

  return jsonResponse(storedEvent);
}
