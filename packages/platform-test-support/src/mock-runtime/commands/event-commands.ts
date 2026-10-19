import {
  isTaskStatus,
  readOptionalString,
  TASK_PHASE,
  TASK_STATUS,
} from "@datacore/lifecycle-vocabulary";

import {
  errorResponse,
  jsonResponse,
  readJsonObjectBody,
  readOptionalObject,
} from "../helpers.ts";
import { MockRuntimeStore } from "../store/runtime-store.ts";
import type { AuthIdentity } from "../types.ts";
import { validateExternalEventPayload } from "../event-schema-validation.ts";
import { completionEvidenceResponse } from "./task-completion-evidence.ts";
import { runtimeCurrentSourceResponse } from "./task-lifecycle-guards.ts";

export async function appendEvent(
  store: MockRuntimeStore,
  request: Request,
  identity: AuthIdentity,
): Promise<Response> {
  const payload = await readJsonObjectBody(request);
  if (payload instanceof Response) return payload;
  const validation = validateExternalEventPayload(payload);
  if (!validation.ok) return validation.response;

  const { content, project, source, type } = validation.payload;
  const payloadContext = readOptionalObject(validation.payload.context);
  const context = payloadContext ? { ...payloadContext } : undefined;
  // Mirrors the Runtime's external event guard (features/tasks/
  // service-context.ts assertExternalTaskEventAllowed): a review verdict
  // written through the generic surface must target a review-phase task that
  // names what it reviews, as record_review_verdict requires.
  if (type === "task_review_verdict") {
    const taskId = readOptionalString(context?.task_id);
    const task = taskId ? store.tasks.get(store.taskKey(project, taskId)) : undefined;
    if (!task) {
      return errorResponse(404, "Task was not found.");
    }
    if (task.phase !== TASK_PHASE.review || !task.review_for) {
      return errorResponse(422, "Review verdicts can only be recorded against review-phase tasks.");
    }
  }
  const eventStatus = readOptionalString(context?.status);
  const impliedStatus = type === "task_complete"
    ? TASK_STATUS.completed
    : type === "task_block"
      ? TASK_STATUS.blocked
      : type === "task_fail"
        ? TASK_STATUS.failed
        : undefined;
  if (impliedStatus && eventStatus && eventStatus !== impliedStatus) {
    return errorResponse(422, "Task lifecycle event status must match its event type.");
  }
  const assertedStatus = impliedStatus ?? (eventStatus && isTaskStatus(eventStatus)
    ? eventStatus
    : undefined);
  if (assertedStatus === TASK_STATUS.completed) {
    const taskId =
      readOptionalString(context?.task_id) ??
      (readOptionalString(context?.work_kind) === "task"
        ? readOptionalString(context?.work_id)
        : undefined);
    if (taskId) {
      const blocked = completionEvidenceResponse({
        additionalContext: context,
        project,
        status: TASK_STATUS.completed,
        store,
        taskId,
      });
      if (blocked) return blocked;
    }
    const staleRuntime = runtimeCurrentSourceResponse({
      project,
      status: TASK_STATUS.completed,
      store,
    });
    if (staleRuntime) return staleRuntime;
  }
  const record = store.appendEventRecord(
    {
      content,
      context,
      project,
      source,
      type,
    },
    identity,
  );
  return jsonResponse(record, 201);
}
