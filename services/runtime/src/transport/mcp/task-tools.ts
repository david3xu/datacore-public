import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";
import {
  readWorkspaceIntent,
  toWorkspaceIntentContext,
} from "@datacore/lifecycle-vocabulary";

import { toApiEnvelope } from "../../features/memory/handlers.js";
import {
  type ApiResponseMode,
  toApiMinimalTaskEventEnvelope,
  toApiTaskReviewReconciliationResponse,
  toApiTaskEventEnvelope,
  toApiTasksResponse,
  toApiWorkers,
  toApiWorkerSummary,
} from "../../features/tasks/serializers.js";
import {
  toApiTaskActionResponse,
  toApiTaskClaim,
  toApiTaskReviewVerdictResponse,
  toApiTaskTeamState,
} from "../../features/tasks/serializers.js";
import type { WorkerStateFilter } from "../../features/workers/service.js";
import { DEFAULT_MCP_SCHEMA_AUDIT_GATE_PROJECTS } from "../../platform/config/index.js";
import { projectGateIncludes } from "../../platform/config/project-gates.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import type {
  McpAuthenticatedIdentity,
  McpHandlerDependencies,
  ToolCallParams,
} from "./tool-types.js";

interface TaskToolHelpers {
  readonly createToolResult: (payload: unknown) => Record<string, unknown>;
  readonly readObject: (
    value: unknown,
    parameter: string,
  ) => Record<string, unknown>;
  readonly readOptionalContext: (
    payload: Record<string, unknown>,
  ) => Record<string, unknown> | undefined;
  readonly readOptionalInteger: (
    payload: Record<string, unknown>,
    key: string,
  ) => number | undefined;
  readonly readOptionalString: (
    payload: Record<string, unknown>,
    key: string,
  ) => string | undefined;
  readonly readOptionalStringArray: (
    payload: Record<string, unknown>,
    key: string,
  ) => readonly string[] | undefined;
  readonly readOptionalWorkerStateFilter: (
    payload: Record<string, unknown>,
  ) => WorkerStateFilter | undefined;
  readonly readRequiredString: (
    payload: Record<string, unknown>,
    key: string,
  ) => string;
}

interface TaskContextBuildOptions {
  readonly includeEstablishedDedicatedFields: boolean;
  readonly includeSchemaAuditDedicatedFields: boolean;
}

const SCHEMA_AUDIT_STRING_CONTEXT_FIELDS = [
  "decision_ref",
  "escalation_reason",
  "parent_task_id",
  "rework_of",
  "review_for",
] as const;

function readResponseMode(
  helpers: TaskToolHelpers,
  payload: Record<string, unknown>,
): ApiResponseMode | undefined {
  const value = helpers.readOptionalString(payload, "response_mode");
  if (value === "compact" || value === "full" || value === "minimal") {
    return value;
  }
  return undefined;
}

function buildEventPayloadFromMcpArguments(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const eventPayload = { ...payload };
  delete eventPayload.response_mode;
  return eventPayload;
}

function isSchemaAuditGateProject(
  payload: Record<string, unknown>,
  dependencies: McpHandlerDependencies,
  helpers: TaskToolHelpers,
): boolean {
  const project = helpers.readOptionalString(payload, "project");
  if (!project) return false;
  return projectGateIncludes(
    dependencies.mcpSchemaAuditGateProjects ?? DEFAULT_MCP_SCHEMA_AUDIT_GATE_PROJECTS,
    project,
  );
}

function buildTaskContextFromMcpArguments(
  payload: Record<string, unknown>,
  helpers: TaskToolHelpers,
  options: TaskContextBuildOptions,
): Record<string, unknown> | undefined {
  const context = {
    ...(helpers.readOptionalContext(payload) ?? {}),
  };

  if (options.includeSchemaAuditDedicatedFields) {
    for (const field of SCHEMA_AUDIT_STRING_CONTEXT_FIELDS) {
      const value = helpers.readOptionalString(payload, field);
      if (value) {
        context[field] = value;
      }
    }

    const dependsOn = helpers.readOptionalStringArray(payload, "depends_on");
    if (dependsOn) {
      context.depends_on = dependsOn;
    }
  }

  if (options.includeEstablishedDedicatedFields) {
    const executorProfileId = helpers.readOptionalString(payload, "executor_profile_id");
    if (executorProfileId) {
      context.executor_profile_id = executorProfileId;
    }

    const reviewFor = helpers.readOptionalString(payload, "review_for");
    if (reviewFor) {
      context.review_for = reviewFor;
    }

    const reviewVerdict = helpers.readOptionalString(payload, "review_verdict");
    if (reviewVerdict) {
      context.review_verdict = reviewVerdict;
    }

    const evidence = helpers.readOptionalStringArray(payload, "evidence");
    if (evidence) {
      context.evidence = evidence;
    }

    const requiredEvidence = helpers.readOptionalStringArray(payload, "required_evidence");
    if (requiredEvidence) {
      context.required_evidence = requiredEvidence;
    }

    if (payload.workspace_intent !== undefined) {
      const workspaceIntent = readWorkspaceIntent(
        helpers.readObject(payload.workspace_intent, "workspace_intent"),
      );
      if (!workspaceIntent) {
        throw new ConfigurationError('"workspace_intent" must declare a valid workspace intent object.', 422, {
          parameter: "workspace_intent",
        });
      }
      context.workspace_intent = toWorkspaceIntentContext(workspaceIntent);
    }

    if (payload.metadata !== undefined) {
      context.metadata = helpers.readObject(payload.metadata, "metadata");
    }
  }

  return Object.keys(context).length > 0 ? context : undefined;
}

export async function dispatchTaskToolCall(
  params: ToolCallParams,
  dependencies: McpHandlerDependencies,
  identity: McpAuthenticatedIdentity,
  helpers: TaskToolHelpers,
): Promise<Record<string, unknown> | undefined> {
  switch (params.name) {
    case runtimeMcp.MCP_TOOL_LOG_EVENT: {
      const eventPayload = buildEventPayloadFromMcpArguments(params.arguments);
      if (eventPayload.type === "project_register") {
        const result = await dependencies.graphsService.registerProject({
          content: helpers.readRequiredString(eventPayload, "content"),
          context: helpers.readOptionalContext(eventPayload),
          project: helpers.readOptionalString(eventPayload, "project"),
          source: helpers.readRequiredString(eventPayload, "source"),
        }, identity);
        return helpers.createToolResult(result);
      }
      const result = await dependencies.memoryService.appendExternalEvent(eventPayload, identity);
      return helpers.createToolResult(
        readResponseMode(helpers, params.arguments) === "minimal"
          ? toApiMinimalTaskEventEnvelope(result)
          : toApiEnvelope(result),
      );
    }
    case runtimeMcp.MCP_TOOL_REGISTER_PROJECT_GRAPH: {
      const result = await dependencies.graphsService.registerProject({
        content: helpers.readRequiredString(params.arguments, "content"),
        context: helpers.readOptionalContext(params.arguments),
        project: helpers.readOptionalString(params.arguments, "project"),
        source: helpers.readRequiredString(params.arguments, "source"),
      }, identity);
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT: {
      const result = await dependencies.graphsService.appendGraphEvent({
        content: helpers.readRequiredString(params.arguments, "content"),
        context: helpers.readObject(params.arguments.context, "context"),
        project: helpers.readOptionalString(params.arguments, "project"),
        source: helpers.readRequiredString(params.arguments, "source"),
        type: helpers.readRequiredString(params.arguments, "type") as Exclude<
          Parameters<typeof dependencies.graphsService.appendGraphEvent>[0]["type"],
          never
        >,
      }, identity);
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT: {
      const result = await dependencies.graphsService.appendGraphEventIdempotently({
        content: helpers.readRequiredString(params.arguments, "content"),
        context: helpers.readObject(params.arguments.context, "context"),
        project: helpers.readOptionalString(params.arguments, "project"),
        source: helpers.readRequiredString(params.arguments, "source"),
        type: helpers.readRequiredString(params.arguments, "type") as Exclude<
          Parameters<typeof dependencies.graphsService.appendGraphEventIdempotently>[0]["type"],
          never
        >,
      }, identity);
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_GET_TASK_TEAM_STATE: {
      const result = await dependencies.tasksService.getTaskTeamState(
        {
          project: helpers.readOptionalString(params.arguments, "project"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        dependencies.workersService,
      );
      return helpers.createToolResult(
        toApiTaskTeamState(result, readResponseMode(helpers, params.arguments)),
      );
    }
    case runtimeMcp.MCP_TOOL_GET_WORKERS: {
      const result = dependencies.workersService.listWorkers(
        {
          cli: helpers.readOptionalString(params.arguments, "cli"),
          state: helpers.readOptionalWorkerStateFilter(params.arguments) ?? "all",
        },
        await dependencies.workersService.resolveSnapshot(),
      );
      return helpers.createToolResult({
        count: result.count,
        presence_source: {
          contract: result.presenceSource.contract,
          ...(result.presenceSource.error
            ? { error: result.presenceSource.error }
            : {}),
          live_count: result.presenceSource.liveCount,
          path: result.presenceSource.path,
          status: result.presenceSource.status,
        },
        registry_source: {
          ...(result.registrySource.error
            ? { error: result.registrySource.error }
            : {}),
          path: result.registrySource.path,
          status: result.registrySource.status,
          worker_count: result.registrySource.workerCount,
        },
        state_filter: result.stateFilter,
        worker_summary: {
          ...toApiWorkerSummary(result.workers),
          registered_count: result.registrySource.workerCount,
        },
        workers: toApiWorkers(result.workers, readResponseMode(helpers, params.arguments)),
      });
    }
    case runtimeMcp.MCP_TOOL_START_TASK: {
      const useSchemaAuditFields = isSchemaAuditGateProject(
        params.arguments,
        dependencies,
        helpers,
      );
      const result = await dependencies.tasksService.startTask({
        assignedTo: helpers.readOptionalString(params.arguments, "assigned_to"),
        context: buildTaskContextFromMcpArguments(params.arguments, helpers, {
          // The established fields (evidence, required_evidence, review_for,
          // review_verdict, executor_profile_id, workspace_intent, metadata) are
          // part of start_task's published contract for every project, and
          // update_task has always honoured them. Gating them to the canary made
          // a top-level required_evidence: [] silently fall back to the
          // six-key implementation default everywhere else.
          includeEstablishedDedicatedFields: true,
          includeSchemaAuditDedicatedFields: useSchemaAuditFields,
        }),
        phase: helpers.readOptionalString(params.arguments, "phase"),
        project: helpers.readOptionalString(params.arguments, "project"),
        source: helpers.readRequiredString(params.arguments, "source"),
        status: helpers.readOptionalString(params.arguments, "status"),
        summary: helpers.readRequiredString(params.arguments, "summary"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
        taskType: helpers.readOptionalString(params.arguments, "task_type"),
      }, identity);
      return helpers.createToolResult(toApiTaskEventEnvelope(result));
    }
    case runtimeMcp.MCP_TOOL_REQUEST_TASK_ACTION: {
      const result = await dependencies.tasksService.requestTaskAction(
        {
          action: helpers.readRequiredString(params.arguments, "action"),
          content: helpers.readOptionalString(params.arguments, "content"),
          project: helpers.readOptionalString(params.arguments, "project"),
          requestedAssignedTo: helpers.readOptionalString(
            params.arguments,
            "requested_assigned_to",
          ),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(toApiTaskActionResponse(result));
    }
    case runtimeMcp.MCP_TOOL_RECORD_REVIEW_VERDICT: {
      const result = await dependencies.tasksService.recordTaskReviewVerdict(
        {
          content: helpers.readRequiredString(params.arguments, "content"),
          evidence: helpers.readOptionalStringArray(params.arguments, "evidence"),
          project: helpers.readOptionalString(params.arguments, "project"),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
          verdict: helpers.readRequiredString(params.arguments, "verdict"),
        },
        identity,
      );
      return helpers.createToolResult(toApiTaskReviewVerdictResponse(result));
    }
    case runtimeMcp.MCP_TOOL_RECONCILE_REVIEW_TASK: {
      const result = await dependencies.tasksService.reconcileReviewTask(
        {
          project: helpers.readOptionalString(params.arguments, "project"),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(toApiTaskReviewReconciliationResponse(result));
    }
    case runtimeMcp.MCP_TOOL_CLAIM_TASK: {
      const result = await dependencies.tasksService.claimTask(
        {
          leaseSeconds: helpers.readOptionalInteger(params.arguments, "lease_seconds"),
          project: helpers.readOptionalString(params.arguments, "project"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(toApiTaskClaim(result));
    }
    case runtimeMcp.MCP_TOOL_UPDATE_TASK: {
      const useSchemaAuditFields = isSchemaAuditGateProject(
        params.arguments,
        dependencies,
        helpers,
      );
      const result = await dependencies.tasksService.updateTask({
        assignedTo: helpers.readOptionalString(params.arguments, "assigned_to"),
        content: helpers.readRequiredString(params.arguments, "content"),
        context: buildTaskContextFromMcpArguments(params.arguments, helpers, {
          includeEstablishedDedicatedFields: true,
          includeSchemaAuditDedicatedFields: useSchemaAuditFields,
        }),
        phase: helpers.readOptionalString(params.arguments, "phase"),
        project: helpers.readOptionalString(params.arguments, "project"),
        source: helpers.readRequiredString(params.arguments, "source"),
        status: helpers.readRequiredString(params.arguments, "status"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
        taskType: helpers.readOptionalString(params.arguments, "task_type"),
      }, identity);
      return helpers.createToolResult(
        readResponseMode(helpers, params.arguments) === "minimal"
          ? toApiMinimalTaskEventEnvelope(result)
          : toApiTaskEventEnvelope(result),
      );
    }
    case runtimeMcp.MCP_TOOL_RELEASE_TASK_CLAIM: {
      const result = await dependencies.tasksService.releaseTaskClaim(
        {
          leaseId: helpers.readRequiredString(params.arguments, "lease_id"),
          project: helpers.readOptionalString(params.arguments, "project"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(toApiTaskClaim(result));
    }
    case runtimeMcp.MCP_TOOL_GET_TASKS: {
      const result = await dependencies.tasksService.listTasks({
        assignedTo: helpers.readOptionalString(params.arguments, "assigned_to"),
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        project: helpers.readOptionalString(params.arguments, "project"),
        status: helpers.readOptionalString(params.arguments, "status"),
        taskId: helpers.readOptionalString(params.arguments, "task_id"),
        taskType: helpers.readOptionalString(params.arguments, "task_type"),
      });
      return helpers.createToolResult(toApiTasksResponse(result));
    }
    default:
      return undefined;
  }
}
