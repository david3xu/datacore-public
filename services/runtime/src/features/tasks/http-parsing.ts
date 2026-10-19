import { ConfigurationError } from "../../platform/errors/index.js";
import type { EventContext } from "../../platform/events/envelope.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import {
  normalizeTopLevelStrings,
  readJsonObject,
  readRequiredStringField as readRequiredString,
  readOptionalStringArrayField as readOptionalStringArray,
  readOptionalStringField as readOptionalString,
} from "../../platform/http/index.js";
import {
  createValidationService,
  toSchemaValidationConfigurationError,
  type ValidationService,
} from "../../platform/validation/index.js";
import { parseOptionalIntegerQueryParameter } from "../shared/query.js";
import type {
  StartTaskInput,
  UpdateTaskInput,
} from "./types.js";

const validation: ValidationService = createValidationService();
const START_TASK_SCHEMA_KEY = "http/task-start-request.json";
const TASK_ACTION_REQUEST_SCHEMA_KEY = "http/task-action-request.json";
const TASK_REVIEW_VERDICT_REQUEST_SCHEMA_KEY = "http/task-review-verdict-request.json";
const TASK_CLAIM_RELEASE_SCHEMA_KEY = "http/task-claim-release-request.json";
const TASK_CLAIM_SCHEMA_KEY = "http/task-claim-request.json";
const UPDATE_TASK_SCHEMA_KEY = "http/task-update-request.json";

interface ClaimTaskRequest {
  readonly leaseSeconds?: number;
  readonly project?: string;
  readonly taskId: string;
}

interface ReleaseTaskClaimRequest {
  readonly leaseId: string;
  readonly project?: string;
  readonly taskId: string;
}

interface RequestTaskActionRequest {
  readonly action: string;
  readonly content?: string;
  readonly project?: string;
  readonly requestedAssignedTo?: string;
  readonly source: string;
  readonly taskId: string;
}

interface RecordTaskReviewVerdictRequest {
  readonly content: string;
  readonly evidence?: readonly string[];
  readonly project?: string;
  readonly source: string;
  readonly taskId: string;
  readonly verdict: string;
}

interface ListTasksRequest {
  readonly assignedTo?: string;
  readonly limit?: number;
  readonly project?: string;
  readonly status?: string;
  readonly taskId?: string;
  readonly taskType?: string;
}

interface TaskScopedQuery {
  readonly project?: string;
  readonly taskId: string;
}

function readOptionalContext(
  payload: Record<string, unknown>,
): EventContext | undefined {
  const value = payload.context;
  if (value === undefined) {
    return undefined;
  }

  if (!isPlainObject(value)) {
    throw new ConfigurationError('"context" must be a JSON object when present.', 422, {
      parameter: "context",
      value,
    });
  }

  return value as EventContext;
}

async function readValidatedPayload(
  request: Request,
  schemaKey: string,
): Promise<Record<string, unknown>> {
  const payload = normalizeTopLevelStrings(await readJsonObject(request));
  const errors = validation.validateAgainst(schemaKey, payload);
  if (errors.length > 0) {
    throw toSchemaValidationConfigurationError(errors);
  }
  return payload;
}

function readRequiredTaskId(
  value: string | null,
  location: "path" | "query",
): string {
  if (!value || !value.trim()) {
    throw new ConfigurationError(`"task_id" ${location} parameter is required.`, 422, {
      parameter: "task_id",
      value,
    });
  }

  return value;
}

export async function readClaimTaskRequest(
  request: Request,
): Promise<ClaimTaskRequest> {
  const payload = await readValidatedPayload(request, TASK_CLAIM_SCHEMA_KEY);
  return {
    leaseSeconds:
      typeof payload.lease_seconds === "number" ? payload.lease_seconds : undefined,
    project: readOptionalString(payload, "project"),
    taskId: readRequiredString(payload, "task_id"),
  };
}

export async function readReleaseTaskClaimRequest(
  request: Request,
): Promise<ReleaseTaskClaimRequest> {
  const payload = await readValidatedPayload(request, TASK_CLAIM_RELEASE_SCHEMA_KEY);
  return {
    leaseId: readRequiredString(payload, "lease_id"),
    project: readOptionalString(payload, "project"),
    taskId: readRequiredString(payload, "task_id"),
  };
}

export async function readStartTaskRequest(
  request: Request,
): Promise<StartTaskInput> {
  const payload = await readValidatedPayload(request, START_TASK_SCHEMA_KEY);
  return {
    assignedTo: readOptionalString(payload, "assigned_to"),
    context: readOptionalContext(payload),
    phase: readOptionalString(payload, "phase"),
    project: readOptionalString(payload, "project"),
    source: readRequiredString(payload, "source"),
    status: readOptionalString(payload, "status"),
    summary: readRequiredString(payload, "summary"),
    taskId: readRequiredString(payload, "task_id"),
    taskType: readOptionalString(payload, "task_type"),
  };
}

export async function readTaskActionRequest(
  request: Request,
): Promise<RequestTaskActionRequest> {
  const payload = await readValidatedPayload(request, TASK_ACTION_REQUEST_SCHEMA_KEY);
  return {
    action: readRequiredString(payload, "action"),
    content:
      typeof payload.content === "string" && payload.content.trim()
        ? payload.content.trim()
        : undefined,
    project: readOptionalString(payload, "project"),
    requestedAssignedTo: readOptionalString(payload, "requested_assigned_to"),
    source: readRequiredString(payload, "source"),
    taskId: readRequiredString(payload, "task_id"),
  };
}

export async function readTaskReviewVerdictRequest(
  request: Request,
): Promise<RecordTaskReviewVerdictRequest> {
  const payload = await readValidatedPayload(request, TASK_REVIEW_VERDICT_REQUEST_SCHEMA_KEY);
  return {
    content: readRequiredString(payload, "content"),
    evidence: readOptionalStringArray(payload, "evidence"),
    project: readOptionalString(payload, "project"),
    source: readRequiredString(payload, "source"),
    taskId: readRequiredString(payload, "task_id"),
    verdict: readRequiredString(payload, "verdict"),
  };
}

export async function readUpdateTaskRequest(
  request: Request,
  taskId: string,
): Promise<UpdateTaskInput> {
  const payload = await readValidatedPayload(request, UPDATE_TASK_SCHEMA_KEY);
  return {
    assignedTo: readOptionalString(payload, "assigned_to"),
    content: readRequiredString(payload, "content"),
    context: readOptionalContext(payload),
    phase: readOptionalString(payload, "phase"),
    project: readOptionalString(payload, "project"),
    source: readRequiredString(payload, "source"),
    status: readRequiredString(payload, "status"),
    taskId: readRequiredTaskId(taskId, "path"),
    taskType: readOptionalString(payload, "task_type"),
  };
}

export function readListTasksRequest(request: Request): ListTasksRequest {
  const url = new URL(request.url);
  return {
    assignedTo: url.searchParams.get("assigned_to") ?? undefined,
    limit: parseOptionalIntegerQueryParameter(
      url.searchParams.get("limit"),
      "limit",
    ),
    project: url.searchParams.get("project") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    taskId: url.searchParams.get("task_id") ?? undefined,
    taskType: url.searchParams.get("task_type") ?? undefined,
  };
}

export function readTaskScopedQuery(request: Request): TaskScopedQuery {
  const url = new URL(request.url);
  return {
    project: url.searchParams.get("project") ?? undefined,
    taskId: readRequiredTaskId(url.searchParams.get("task_id"), "query"),
  };
}
