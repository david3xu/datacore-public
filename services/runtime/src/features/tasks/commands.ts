import {
  TASK_PHASE,
  TASK_STATUS,
  readOptionalString,
  readOptionalStringArray,
} from "@datacore/lifecycle-vocabulary";
import { ConfigurationError } from "../../platform/errors/index.js";
import type { EventContext } from "../../platform/events/envelope.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { MemoryService } from "../memory/service.js";
import type { ReviewVerdict, TaskAction } from "./parsing.js";
import type {
  TaskActionRequestResult,
  TaskReviewVerdictResult,
  TaskView,
} from "./types.js";

interface RequestTaskActionInput {
  readonly action: string;
  readonly content?: string;
  readonly project?: string;
  readonly requestedAssignedTo?: string;
  readonly source: string;
  readonly taskId: string;
}

interface RecordTaskReviewVerdictInput {
  readonly content: string;
  readonly evidence?: readonly string[];
  readonly project?: string;
  readonly source: string;
  readonly taskId: string;
  readonly verdict: string;
}

export async function appendTaskActionRequest(input: {
  readonly defaultActionContent: (
    action: TaskAction,
    requestedAssignedTo?: string,
  ) => string;
  readonly identity?: AuthenticatedRequestIdentity;
  readonly memoryService: MemoryService;
  readonly normalizeTaskAction: (value: string) => TaskAction;
  readonly normalizeTaskId: (taskId: string) => string;
  readonly readExistingTask: (
    project: string | undefined,
    taskId: string,
  ) => Promise<TaskView>;
  readonly request: RequestTaskActionInput;
}): Promise<TaskActionRequestResult> {
  const taskId = input.normalizeTaskId(input.request.taskId);
  const action = input.normalizeTaskAction(input.request.action);
  const existingTask = await input.readExistingTask(input.request.project, taskId);
  if (
    action === "review" &&
    (
      existingTask.status !== TASK_STATUS.completed ||
      (existingTask.phase !== TASK_PHASE.implementation && existingTask.phase !== TASK_PHASE.rework)
    )
  ) {
    throw new ConfigurationError(
      "Review can only be requested for completed implementation or rework tasks.",
      422,
      {
        action,
        phase: existingTask.phase,
        status: existingTask.status,
        task_id: existingTask.taskId,
      },
    );
  }
  const content =
    readOptionalString(input.request.content) ??
    input.defaultActionContent(action, input.request.requestedAssignedTo);

  const context: EventContext = {
    action,
    status: existingTask.status,
    summary: existingTask.summary,
    task_id: existingTask.taskId,
  };
  if (existingTask.assignedTo) {
    context.assigned_to = existingTask.assignedTo;
  }
  if (existingTask.taskType) {
    context.task_type = existingTask.taskType;
  }
  if (input.request.requestedAssignedTo) {
    context.requested_assigned_to = input.request.requestedAssignedTo;
  }

  const event = await input.memoryService.appendEvent(
    {
      content,
      context,
      project: existingTask.project,
      source: input.request.source,
      type: "task_action_request",
    },
    input.identity,
  );

  return {
    acceptedAction: action,
    currentAssignedTo: existingTask.assignedTo,
    currentStatus: existingTask.status,
    event,
    requestedAssignedTo: input.request.requestedAssignedTo,
    taskId: existingTask.taskId,
  };
}

export async function appendTaskReviewVerdict(input: {
  readonly identity?: AuthenticatedRequestIdentity;
  readonly memoryService: MemoryService;
  readonly normalizeReviewVerdict: (value: string) => ReviewVerdict;
  readonly normalizeTaskId: (taskId: string) => string;
  readonly readExistingTask: (
    project: string | undefined,
    taskId: string,
  ) => Promise<TaskView>;
  readonly request: RecordTaskReviewVerdictInput;
}): Promise<TaskReviewVerdictResult> {
  const taskId = input.normalizeTaskId(input.request.taskId);
  const verdict = input.normalizeReviewVerdict(input.request.verdict);
  const existingTask = await input.readExistingTask(input.request.project, taskId);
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

  const evidence = readOptionalStringArray(input.request.evidence);
  const context: EventContext = {
    phase: "review",
    review_for: existingTask.reviewFor,
    review_verdict: verdict,
    status: existingTask.status,
    summary: existingTask.summary,
    task_id: existingTask.taskId,
  };
  if (existingTask.assignedTo) {
    context.assigned_to = existingTask.assignedTo;
  }
  if (existingTask.taskType) {
    context.task_type = existingTask.taskType;
  }
  if (evidence.length > 0) {
    context.evidence = [...evidence];
  }

  const event = await input.memoryService.appendEvent(
    {
      content: input.request.content,
      context,
      project: existingTask.project,
      source: input.request.source,
      type: "task_review_verdict",
    },
    input.identity,
  );

  return {
    acceptedVerdict: verdict,
    currentStatus: existingTask.status,
    event,
    reviewFor: existingTask.reviewFor,
    taskId: existingTask.taskId,
  };
}
