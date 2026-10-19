import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";

import { toApiEnvelope } from "../../features/memory/handlers.js";
import {
  toApiPlanningLedger,
  toApiPlanningLedgersResponse,
} from "../../features/planning-ledgers/serializers.js";
import type {
  McpAuthenticatedIdentity,
  McpHandlerDependencies,
  ToolCallParams,
} from "./tool-types.js";

type LedgerStatus = "open" | "closed" | "abandoned" | undefined;

interface PlanningLedgerToolHelpers {
  readonly createToolResult: (payload: unknown) => Record<string, unknown>;
  readonly readObject: (value: unknown, parameter: string) => Record<string, unknown>;
  readonly readOptionalInteger: (
    payload: Record<string, unknown>,
    key: string,
  ) => number | undefined;
  readonly readOptionalPlanningLedgerStatus: (
    payload: Record<string, unknown>,
  ) => LedgerStatus;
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

async function appendPlanningLedgerToolEvent(
  dependencies: McpHandlerDependencies,
  identity: McpAuthenticatedIdentity,
  params: ToolCallParams,
  type: "ledger_create" | "ledger_revise" | "ledger_link" | "ledger_close",
  helpers: PlanningLedgerToolHelpers,
): Promise<Record<string, unknown>> {
  const event = await dependencies.memoryService.appendEvent(
    {
      content: helpers.readRequiredString(params.arguments, "content"),
      context: helpers.readObject(params.arguments.context, "context"),
      project: helpers.readOptionalString(params.arguments, "project"),
      source: helpers.readRequiredString(params.arguments, "source"),
      type,
    },
    identity,
  );

  return helpers.createToolResult(toApiEnvelope(event));
}

export async function dispatchPlanningLedgerToolCall(
  params: ToolCallParams,
  dependencies: McpHandlerDependencies,
  identity: McpAuthenticatedIdentity,
  helpers: PlanningLedgerToolHelpers,
): Promise<Record<string, unknown> | undefined> {
  switch (params.name) {
    case runtimeMcp.MCP_TOOL_GET_PLANNING_LEDGERS: {
      const ledgerId = helpers.readOptionalString(params.arguments, "ledger_id");
      const project = helpers.readOptionalString(params.arguments, "project");
      if (ledgerId) {
        const ledger = await dependencies.planningLedgersService.getPlanningLedger({
          ledgerId,
          project,
        });
        return helpers.createToolResult({
          count: ledger ? 1 : 0,
          ledgers: ledger ? [toApiPlanningLedger(ledger)] : [],
          project: ledger?.project ?? project ?? null,
        });
      }

      const result = await dependencies.planningLedgersService.listPlanningLedgers({
        ledgerStatus: helpers.readOptionalPlanningLedgerStatus(params.arguments),
        linkedTaskId: helpers.readOptionalString(params.arguments, "linked_task_id"),
        limit: helpers.readOptionalInteger(params.arguments, "limit"),
        project,
      });
      return helpers.createToolResult(toApiPlanningLedgersResponse(result));
    }
    case runtimeMcp.MCP_TOOL_CREATE_PLANNING_LEDGER:
      return appendPlanningLedgerToolEvent(
        dependencies,
        identity,
        params,
        "ledger_create",
        helpers,
      );
    case runtimeMcp.MCP_TOOL_REVISE_PLANNING_LEDGER:
      return appendPlanningLedgerToolEvent(
        dependencies,
        identity,
        params,
        "ledger_revise",
        helpers,
      );
    case runtimeMcp.MCP_TOOL_LINK_PLANNING_LEDGER:
      return appendPlanningLedgerToolEvent(
        dependencies,
        identity,
        params,
        "ledger_link",
        helpers,
      );
    case runtimeMcp.MCP_TOOL_CLOSE_PLANNING_LEDGER:
      return appendPlanningLedgerToolEvent(
        dependencies,
        identity,
        params,
        "ledger_close",
        helpers,
      );
    case runtimeMcp.MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER: {
      const result = await dependencies.frontDoorLedgerTasksService.createTaskFromPlanningLedger(
        {
          assignedTo: helpers.readOptionalString(params.arguments, "assigned_to"),
          content: helpers.readOptionalString(params.arguments, "content"),
          decisionRef: helpers.readOptionalString(params.arguments, "decision_ref"),
          dependsOn: helpers.readOptionalStringArray(params.arguments, "depends_on"),
          evidence: helpers.readOptionalStringArray(params.arguments, "evidence"),
          itemId: helpers.readRequiredString(params.arguments, "item_id"),
          ledgerId: helpers.readRequiredString(params.arguments, "ledger_id"),
          ledgerLinkType: helpers.readOptionalString(params.arguments, "ledger_link_type"),
          parentTaskId: helpers.readOptionalString(params.arguments, "parent_task_id"),
          phase: helpers.readRequiredString(params.arguments, "phase"),
          project: helpers.readOptionalString(params.arguments, "project"),
          requiredEvidence: helpers.readOptionalStringArray(params.arguments, "required_evidence"),
          reviewFor: helpers.readOptionalString(params.arguments, "review_for"),
          reworkOf: helpers.readOptionalString(params.arguments, "rework_of"),
          source: helpers.readRequiredString(params.arguments, "source"),
          status: helpers.readOptionalString(params.arguments, "status"),
          summary: helpers.readOptionalString(params.arguments, "summary"),
          taskId: helpers.readRequiredString(params.arguments, "task_id"),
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
    default:
      return undefined;
  }
}
