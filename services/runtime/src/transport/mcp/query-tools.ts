import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";

import { PermanentError } from "../../platform/errors/index.js";
import { toApiEnvelope } from "../../features/memory/handlers.js";
import { toApiFact } from "../../features/facts/handlers.js";
import { toApiQuestionsResponse } from "../../features/questions/handlers.js";
import {
  GRAPH_EVENT_TYPES,
  isGraphEventType,
  type GraphEventType,
} from "../../platform/events/types.js";
import type {
  McpAuthenticatedIdentity,
  McpHandlerDependencies,
  ToolCallParams,
} from "./tool-types.js";

interface QueryToolHelpers {
  readonly createToolResult: (payload: unknown) => Record<string, unknown>;
  readonly readOptionalExtraContext: (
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
  readonly readRequiredString: (
    payload: Record<string, unknown>,
    key: string,
  ) => string;
}

function readOptionalGraphEventType(
  helpers: QueryToolHelpers,
  payload: Record<string, unknown>,
): GraphEventType | undefined {
  const value = helpers.readOptionalString(payload, "type");
  if (!value) {
    return undefined;
  }

  if (!isGraphEventType(value)) {
    throw new PermanentError(
      `Expected \"type\" to be one of: ${Array.from(GRAPH_EVENT_TYPES).join(", ")}.`,
      422,
      {
        allowed_values: Array.from(GRAPH_EVENT_TYPES),
        key: "type",
        value,
      },
    );
  }

  return value;
}

export async function dispatchQueryToolCall(
  params: ToolCallParams,
  dependencies: McpHandlerDependencies,
  identity: McpAuthenticatedIdentity,
  helpers: QueryToolHelpers,
): Promise<Record<string, unknown> | undefined> {
  switch (params.name) {
    case runtimeMcp.MCP_TOOL_GET_WORKFLOW_TEMPLATES: {
      const response = dependencies.workflowTemplatesService.listTemplates({
        id: helpers.readOptionalString(params.arguments, "id"),
      });
      return helpers.createToolResult(
        dependencies.workflowTemplatesService.toApiListResponse(response),
      );
    }
    case runtimeMcp.MCP_TOOL_INSTANTIATE_TEMPLATE: {
      const result = await dependencies.workflowTemplatesService.instantiate(
        {
          assignedTo: helpers.readOptionalString(params.arguments, "assigned_to"),
          extraContext: helpers.readOptionalExtraContext(params.arguments),
          project: helpers.readOptionalString(params.arguments, "project"),
          source: helpers.readRequiredString(params.arguments, "source"),
          summaryOverride: helpers.readOptionalString(params.arguments, "summary_override"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
          taskTypeOverride: helpers.readOptionalString(params.arguments, "task_type_override"),
          templateId: helpers.readRequiredString(params.arguments, "template_id"),
        },
        identity,
      );
      return helpers.createToolResult(toApiEnvelope(result));
    }
    case runtimeMcp.MCP_TOOL_SEARCH: {
      const result = await dependencies.memoryService.searchEvents({
        compressionSource: helpers.readOptionalString(params.arguments, "compression_source"),
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        memoryKind: helpers.readOptionalString(params.arguments, "memory_kind"),
        originSessionId: helpers.readOptionalString(params.arguments, "origin_session_id"),
        phase: helpers.readOptionalString(params.arguments, "phase"),
        project: helpers.readOptionalString(params.arguments, "project"),
        query: helpers.readRequiredString(params.arguments, "query"),
        retrieval: helpers.readOptionalString(params.arguments, "retrieval"),
        source: helpers.readOptionalString(params.arguments, "source"),
        taskId: helpers.readOptionalString(params.arguments, "task_id"),
        type: helpers.readOptionalString(params.arguments, "type"),
        workerSessionEventId: helpers.readOptionalString(params.arguments, "worker_session_event_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_GET_MEMORY_COMPRESSION_CANDIDATES: {
      const result = await dependencies.memoryService.listMemoryCompressionCandidates({
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        memoryKind: helpers.readOptionalString(params.arguments, "memory_kind"),
        originSessionId: helpers.readOptionalString(params.arguments, "origin_session_id"),
        phase: helpers.readOptionalString(params.arguments, "phase"),
        project: helpers.readOptionalString(params.arguments, "project"),
        redactionState: helpers.readOptionalString(params.arguments, "redaction_state"),
        source: helpers.readOptionalString(params.arguments, "source"),
        taskId: helpers.readOptionalString(params.arguments, "task_id"),
        type: helpers.readOptionalString(params.arguments, "type"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_WARM_START: {
      const result = await dependencies.contextService.assembleWarmStart({
        agent: helpers.readRequiredString(params.arguments, "agent"),
        budgetTokens: helpers.readOptionalInteger(params.arguments, "budget_tokens"),
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        project: helpers.readOptionalString(params.arguments, "project"),
        taskId: helpers.readOptionalString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_GET_FACTS: {
      const result = await dependencies.factsService.listFacts({
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        project: helpers.readOptionalString(params.arguments, "project"),
        query: helpers.readOptionalString(params.arguments, "query"),
        tag: helpers.readOptionalString(params.arguments, "tag"),
        type: helpers.readOptionalString(params.arguments, "type"),
      });
      return helpers.createToolResult({
        count: result.count,
        facts: result.results.map(toApiFact),
        project: result.project,
      });
    }
    case runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_EVENTS: {
      const result = await dependencies.graphsService.listGraphEvents({
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        project: helpers.readOptionalString(params.arguments, "project"),
        since: helpers.readOptionalString(params.arguments, "since"),
        source: helpers.readOptionalString(params.arguments, "source"),
        type: readOptionalGraphEventType(helpers, params.arguments),
        until: helpers.readOptionalString(params.arguments, "until"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_HISTORY: {
      const result = await dependencies.graphsService.getProjectGraphHistory({
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        offset: helpers.readOptionalInteger(params.arguments, "offset"),
        project: helpers.readOptionalString(params.arguments, "project"),
        since: helpers.readOptionalString(params.arguments, "since"),
        source: helpers.readOptionalString(params.arguments, "source"),
        type: readOptionalGraphEventType(helpers, params.arguments),
        until: helpers.readOptionalString(params.arguments, "until"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_GAPS: {
      const result = await dependencies.graphsService.getProjectGraphGaps({
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        project: helpers.readOptionalString(params.arguments, "project"),
        since: helpers.readOptionalString(params.arguments, "since"),
        source: helpers.readOptionalString(params.arguments, "source"),
        until: helpers.readOptionalString(params.arguments, "until"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_NEIGHBORHOOD: {
      const result = await dependencies.graphsService.getProjectGraphNeighborhood({
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        nodeId: helpers.readRequiredString(params.arguments, "node_id"),
        project: helpers.readOptionalString(params.arguments, "project"),
        since: helpers.readOptionalString(params.arguments, "since"),
        source: helpers.readOptionalString(params.arguments, "source"),
        until: helpers.readOptionalString(params.arguments, "until"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_SNAPSHOT: {
      const result = await dependencies.graphsService.getProjectGraphSnapshot({
        project: helpers.readOptionalString(params.arguments, "project"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_GET_QUESTIONS: {
      const result = await dependencies.questionsService.listQuestions({
        directedTo: helpers.readOptionalString(params.arguments, "directed_to"),
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        project: helpers.readOptionalString(params.arguments, "project"),
        status: helpers.readOptionalString(params.arguments, "status"),
        taskId: helpers.readOptionalString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(toApiQuestionsResponse(result));
    }
    default:
      return undefined;
  }
}
