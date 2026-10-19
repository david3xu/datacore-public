import {
  RUNTIME_EVENTS_PATH,
  RUNTIME_EXECUTOR_CAPABILITY_PROJECTIONS_PATH,
  RUNTIME_MEMORY_COMPRESSION_CANDIDATES_PATH,
  RUNTIME_TASK_CLAIMS_PATH,
  RUNTIME_TASK_CLAIMS_RELEASE_PATH,
  RUNTIME_TASK_TEAM_STATE_PATH,
  RUNTIME_TASKS_PATH,
  RUNTIME_TASKS_PREFIX,
  RUNTIME_WARM_START_PATH,
  RUNTIME_WORKER_SESSIONS_PATH,
} from "@datacore/runtime-contracts";

import type {
  AppendEventInput,
  ClaimTaskInput,
  GetTaskTeamStateInput,
  ListEventsInput,
  ListMemoryCompressionCandidatesInput,
  ListTasksInput,
  ListWorkerSessionsInput,
  PublishExecutorCapabilityProjectionInput,
  ReleaseTaskClaimInput,
  StartTaskInput,
  UpdateTaskInput,
  WarmStartInput,
} from "./types.ts";
import {
  projectOrScope,
  requireWorkProject,
} from "./helpers.ts";
import {
  buildJsonRequestInit,
  createForwardedAgentHeaders,
} from "../transport.ts";

interface JsonRequest {
  readonly init: RequestInit;
  readonly url: URL;
}

function buildJsonRequest(
  url: URL,
  body: unknown,
  method: "PATCH" | "POST" = "POST",
  headers?: HeadersInit,
): JsonRequest {
  return { init: buildJsonRequestInit(body, method, headers), url };
}

function setSearchParam(
  url: URL,
  key: string,
  value: number | string | undefined,
): void {
  if (value !== undefined) {
    url.searchParams.set(key, String(value));
  }
}

function setProjectParam(
  url: URL,
  inputProject: string | undefined,
  projectScope: string | undefined,
): void {
  const project = projectOrScope(inputProject, projectScope);
  if (project !== undefined) {
    url.searchParams.set("project", project);
  }
}

function buildRequiredProjectBody(
  inputProject: string | undefined,
  operation: string,
): { readonly project: string } {
  return { project: requireWorkProject(inputProject, operation) };
}

export function buildListRunnableTasksUrl(
  baseUrl: string,
  project: string | undefined,
  taskScanLimit: number,
): URL {
  return buildListTasksUrl(baseUrl, undefined, {
    status: "active",
    limit: taskScanLimit,
    ...(project ? { project } : {}),
  });
}

export function buildListTasksUrl(
  baseUrl: string,
  projectScope: string | undefined,
  input: ListTasksInput,
): URL {
  const url = new URL(RUNTIME_TASKS_PATH, baseUrl);
  setSearchParam(url, "status", input.status);
  setSearchParam(url, "limit", input.limit);
  setProjectParam(url, input.project, projectScope);
  setSearchParam(url, "assigned_to", input.assignedTo);
  setSearchParam(url, "task_id", input.taskId);
  setSearchParam(url, "task_type", input.taskType);
  return url;
}

export function buildStartTaskRequest(
  baseUrl: string,
  input: StartTaskInput,
): JsonRequest {
  return buildJsonRequest(new URL(RUNTIME_TASKS_PATH, baseUrl), {
    ...(input.assignedTo !== undefined ? { assigned_to: input.assignedTo } : {}),
    ...(input.context ? { context: input.context } : {}),
    ...buildRequiredProjectBody(input.project, "startTask"),
    source: input.source,
    ...(input.status !== undefined ? { status: input.status } : {}),
    summary: input.summary,
    task_id: input.taskId,
    ...(input.taskType !== undefined ? { task_type: input.taskType } : {}),
  });
}

export function buildWarmStartRequest(
  baseUrl: string,
  projectScope: string | undefined,
  input: WarmStartInput,
): JsonRequest {
  const project = projectOrScope(input.project, projectScope);
  return buildJsonRequest(new URL(RUNTIME_WARM_START_PATH, baseUrl), {
    agent: input.agent,
    ...(input.budgetTokens !== undefined
      ? { budget_tokens: input.budgetTokens }
      : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(project !== undefined ? { project } : {}),
    ...(input.taskId !== undefined ? { task_id: input.taskId } : {}),
  });
}

export function buildListMemoryCompressionCandidatesUrl(
  baseUrl: string,
  projectScope: string | undefined,
  input: ListMemoryCompressionCandidatesInput,
): URL {
  const url = new URL(RUNTIME_MEMORY_COMPRESSION_CANDIDATES_PATH, baseUrl);
  setSearchParam(url, "limit", input.limit);
  setProjectParam(url, input.project, projectScope);
  setSearchParam(url, "redaction_state", input.redactionState);
  setSearchParam(url, "source", input.source);
  setSearchParam(url, "type", input.type);
  setSearchParam(url, "memory_kind", input.memoryKind);
  setSearchParam(url, "origin_session_id", input.originSessionId);
  setSearchParam(url, "task_id", input.taskId);
  setSearchParam(url, "phase", input.phase);
  return url;
}

export function buildClaimTaskRequest(
  baseUrl: string,
  input: ClaimTaskInput,
): JsonRequest {
  return buildJsonRequest(new URL(RUNTIME_TASK_CLAIMS_PATH, baseUrl), {
    ...(input.leaseSeconds !== undefined
      ? { lease_seconds: input.leaseSeconds }
      : {}),
    ...buildRequiredProjectBody(input.project, "claimTask"),
    task_id: input.taskId,
  });
}

export function buildPublishExecutorCapabilityProjectionRequest(
  baseUrl: string,
  input: PublishExecutorCapabilityProjectionInput,
): JsonRequest {
  // No project in the body by design. Per ADR 0026 the projection is a
  // per-Coordinator assertion whose capability entries carry project matchers
  // internally, so project is not a dimension of this request.
  return buildJsonRequest(
    new URL(RUNTIME_EXECUTOR_CAPABILITY_PROJECTIONS_PATH, baseUrl),
    { projection: input.projection },
  );
}

export function buildTaskTeamStateUrl(
  baseUrl: string,
  input: GetTaskTeamStateInput,
): URL {
  const url = new URL(RUNTIME_TASK_TEAM_STATE_PATH, baseUrl);
  url.searchParams.set("task_id", input.taskId);
  url.searchParams.set("project", requireWorkProject(input.project, "getTaskTeamState"));
  return url;
}

export function buildReleaseTaskClaimRequest(
  baseUrl: string,
  input: ReleaseTaskClaimInput,
): JsonRequest {
  return buildJsonRequest(new URL(RUNTIME_TASK_CLAIMS_RELEASE_PATH, baseUrl), {
    lease_id: input.leaseId,
    ...buildRequiredProjectBody(input.project, "releaseTaskClaim"),
    task_id: input.taskId,
  });
}

export function buildUpdateTaskRequest(
  baseUrl: string,
  input: UpdateTaskInput,
): JsonRequest {
  return buildJsonRequest(
    new URL(
      `${RUNTIME_TASKS_PREFIX}${encodeURIComponent(input.taskId)}`,
      baseUrl,
    ),
    {
      ...(input.assignedTo !== undefined ? { assigned_to: input.assignedTo } : {}),
      content: input.content,
      ...(input.context ? { context: input.context } : {}),
      ...buildRequiredProjectBody(input.project, "updateTask"),
      source: input.source,
      status: input.status,
      ...(input.taskType !== undefined ? { task_type: input.taskType } : {}),
    },
    "PATCH",
    createForwardedAgentHeaders(input.forwardedAgentId),
  );
}

export function buildAppendEventRequest(
  baseUrl: string,
  input: AppendEventInput,
): JsonRequest {
  return buildJsonRequest(
    new URL(RUNTIME_EVENTS_PATH, baseUrl),
    {
      content: input.content,
      ...(input.context ? { context: input.context } : {}),
      ...buildRequiredProjectBody(input.project, "appendEvent"),
      source: input.source,
      type: input.type,
    },
    "POST",
    createForwardedAgentHeaders(input.forwardedAgentId),
  );
}

export function buildListEventsUrl(
  baseUrl: string,
  projectScope: string | undefined,
  input: ListEventsInput,
): URL {
  const url = new URL(RUNTIME_EVENTS_PATH, baseUrl);
  setSearchParam(url, "limit", input.limit);
  setProjectParam(url, input.project, projectScope);
  setSearchParam(url, "since", input.since);
  setSearchParam(url, "source", input.source);
  setSearchParam(url, "type", input.type);
  setSearchParam(url, "until", input.until);
  return url;
}

export function buildListWorkerSessionsUrl(
  baseUrl: string,
  projectScope: string | undefined,
  input: ListWorkerSessionsInput,
): URL {
  const url = new URL(RUNTIME_WORKER_SESSIONS_PATH, baseUrl);
  setSearchParam(url, "limit", input.limit);
  setSearchParam(url, "owner_agent", input.ownerAgent);
  setProjectParam(url, input.project, projectScope);
  setSearchParam(url, "state", input.state);
  setSearchParam(url, "task_id", input.taskId);
  setSearchParam(url, "tool", input.tool);
  return url;
}
