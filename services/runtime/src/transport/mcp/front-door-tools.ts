import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";

import type {
  ApiResponseMode,
} from "../../features/tasks/serializers.js";
import type {
  McpAuthenticatedIdentity,
  McpHandlerDependencies,
  ToolCallParams,
} from "./tool-types.js";

interface FrontDoorToolHelpers {
  readonly createToolResult: (payload: unknown) => Record<string, unknown>;
  readonly readObject: (
    value: unknown,
    parameter: string,
  ) => Record<string, unknown>;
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
  readonly readRequiredString: (
    payload: Record<string, unknown>,
    key: string,
  ) => string;
}

function readResponseMode(
  helpers: FrontDoorToolHelpers,
  payload: Record<string, unknown>,
): ApiResponseMode | undefined {
  const value = helpers.readOptionalString(payload, "response_mode");
  if (value === "compact" || value === "full" || value === "minimal") {
    return value;
  }
  return undefined;
}

export async function dispatchFrontDoorToolCall(
  params: ToolCallParams,
  dependencies: McpHandlerDependencies,
  identity: McpAuthenticatedIdentity,
  helpers: FrontDoorToolHelpers,
): Promise<Record<string, unknown> | undefined> {
  switch (params.name) {
    case runtimeMcp.MCP_TOOL_FRONT_DOOR_BRIEFING: {
      const result = await dependencies.frontDoorBriefingService.assembleBriefing({
        budgetTokens: helpers.readOptionalInteger(params.arguments, "budget_tokens"),
        decisionsLimit: helpers.readOptionalInteger(params.arguments, "decisions_limit"),
        frontDoorIdentity: identity.authenticatedAgentId,
        lessonsLimit: helpers.readOptionalInteger(params.arguments, "lessons_limit"),
        project: helpers.readOptionalString(params.arguments, "project"),
        responseMode: readResponseMode(helpers, params.arguments),
        taskId: helpers.readOptionalString(params.arguments, "task_id"),
        taskLimit: helpers.readOptionalInteger(params.arguments, "task_limit"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_FRONT_DOOR_HEALTH_OF: {
      const result = await dependencies.frontDoorActionsService.healthOf({
        project: helpers.readOptionalString(params.arguments, "project"),
        responseMode: readResponseMode(helpers, params.arguments),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_EXPLAIN_TASK_BLOCKERS: {
      const result = await dependencies.frontDoorActionHelpersService.explainTaskBlockers({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_CONTINUE_TASK: {
      const result = await dependencies.frontDoorActionHelpersService.continueTask(
        {
          content: helpers.readOptionalString(params.arguments, "content"),
          project: helpers.readOptionalString(params.arguments, "project"),
          requestedAssignedTo: helpers.readOptionalString(params.arguments, "requested_assigned_to"),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_FRONT_DOOR_NEXT_ACTION_OF: {
      const result = await dependencies.frontDoorNextActionService.nextActionOf({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_CLOSE_HANDOFF_OF: {
      const result = await dependencies.frontDoorCloseHandoffService.handoffOf({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_PREPARE_CLOSE_TRANSITION: {
      const result = await dependencies.frontDoorCloseFlowService.prepareCloseTransition({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_REVIEW_HANDOFF_OF: {
      const result = await dependencies.frontDoorReviewHandoffService.handoffOf({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_REVIEW_HANDOFF_EVIDENCE: {
      const result = await dependencies.frontDoorReviewHandoffEvidenceService.summarizeEvidence({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_PREPARE_REVIEW_FLOW: {
      const result = await dependencies.frontDoorReviewFlowService.prepareReviewFlow(
        {
          project: helpers.readOptionalString(params.arguments, "project"),
          requestedReviewer: helpers.readOptionalString(params.arguments, "requested_reviewer"),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_RESUME_REWORK_FLOW: {
      const result = await dependencies.frontDoorReworkFlowService.resumeReworkFlow(
        {
          content: helpers.readOptionalString(params.arguments, "content"),
          project: helpers.readOptionalString(params.arguments, "project"),
          requestedAssignedTo: helpers.readOptionalString(params.arguments, "requested_assigned_to"),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_PREPARE_EXECUTION_TRANSITION: {
      const result = await dependencies.frontDoorExecutionFlowService.prepareExecutionTransition(
        {
          content: helpers.readOptionalString(params.arguments, "content"),
          project: helpers.readOptionalString(params.arguments, "project"),
          requestedAssignedTo: helpers.readOptionalString(params.arguments, "requested_assigned_to"),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_PROJECT_WORKFLOW_QUEUE: {
      const result = await dependencies.frontDoorProjectQueueService.summarizeQueue({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskLimit: helpers.readOptionalInteger(params.arguments, "task_limit"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_PROJECT_NEXT_WORK_SET: {
      const result = await dependencies.frontDoorProjectNextWorkService.summarizeNextWork({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskLimit: helpers.readOptionalInteger(params.arguments, "task_limit"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_PROJECT_STAFFING_DASHBOARD: {
      const result = await dependencies.frontDoorProjectStaffingDashboardService.summarizeStaffing({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskLimit: helpers.readOptionalInteger(params.arguments, "task_limit"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_SHAPE_TASK_FOR_EXECUTION: {
      const result = await dependencies.frontDoorShapeTaskService.shapeTaskForExecution({
        project: helpers.readOptionalString(params.arguments, "project"),
        taskId: helpers.readRequiredString(params.arguments, "task_id"),
      });
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_START_LIFECYCLE_WORK: {
      const result = await dependencies.frontDoorStartLifecycleWorkService.startLifecycleWork(
        {
          assignedTo: helpers.readOptionalString(params.arguments, "assigned_to"),
          decisionRef: helpers.readOptionalString(params.arguments, "decision_ref"),
          description: helpers.readRequiredString(params.arguments, "description"),
          evidenceRequired: helpers.readOptionalStringArray(params.arguments, "evidence_required"),
          implementationTaskId: helpers.readOptionalString(params.arguments, "implementation_task_id"),
          ledgerId: helpers.readOptionalString(params.arguments, "ledger_id"),
          project: helpers.readRequiredString(params.arguments, "project"),
          responseMode: readResponseMode(helpers, params.arguments),
          reviewerHint: helpers.readOptionalString(params.arguments, "reviewer_hint"),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskType: helpers.readOptionalString(params.arguments, "task_type"),
          workspaceIntent:
            params.arguments.workspace_intent === undefined
              ? undefined
              : helpers.readObject(params.arguments.workspace_intent, "workspace_intent"),
        },
        identity,
      );
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_SEND_TO_REVIEW: {
      const result = await dependencies.frontDoorActionsService.sendToReview(
        {
          content: helpers.readOptionalString(params.arguments, "content"),
          project: helpers.readOptionalString(params.arguments, "project"),
          requestedReviewer: helpers.readOptionalString(params.arguments, "requested_reviewer"),
          responseMode: readResponseMode(helpers, params.arguments),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_WAKE_WORKER: {
      const result = await dependencies.frontDoorActionsService.wakeWorker(
        {
          content: helpers.readOptionalString(params.arguments, "content"),
          project: helpers.readOptionalString(params.arguments, "project"),
          requestedAssignedTo: helpers.readOptionalString(params.arguments, "requested_assigned_to"),
          responseMode: readResponseMode(helpers, params.arguments),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(result);
    }
    case runtimeMcp.MCP_TOOL_REQUEST_REWORK: {
      const result = await dependencies.frontDoorActionsService.requestRework(
        {
          content: helpers.readRequiredString(params.arguments, "content"),
          evidence: helpers.readOptionalStringArray(params.arguments, "evidence"),
          project: helpers.readOptionalString(params.arguments, "project"),
          source: helpers.readRequiredString(params.arguments, "source"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
        },
        identity,
      );
      return helpers.createToolResult(result);
    }
    default:
      return undefined;
  }
}
