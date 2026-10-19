import { PermanentError } from "../../platform/errors/index.js";
import {
  assertMcpToolAllowedForBundles,
  requiredMcpToolScopes,
  type McpToolBundle,
} from "../../platform/contracts/mcp-tools.js";
import { assertRequiredScopes } from "../../platform/identity/index.js";
import type {
  McpHandlerDependencies,
  ToolCallParams,
} from "./tool-types.js";
import {
  createToolResult,
  readObject,
  readOptionalContext,
  readOptionalExtraContext,
  readOptionalInteger,
  readOptionalPlanningLedgerStatus,
  readOptionalString,
  readOptionalStringArray,
  readOptionalWorkerStateFilter,
  readRequiredString,
} from "./mcp-helpers.js";
import { dispatchPlanningLedgerToolCall } from "./planning-ledger-tools.js";
import { dispatchQueryToolCall } from "./query-tools.js";
import { dispatchFrontDoorToolCall } from "./front-door-tools.js";
import { dispatchOperatorToolCall } from "./operator-tools.js";
import { dispatchTaskToolCall } from "./task-tools.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";

export async function dispatchToolCall(
  params: ToolCallParams,
  dependencies: McpHandlerDependencies,
  identity: AuthenticatedRequestIdentity,
  toolBundles?: readonly McpToolBundle[],
): Promise<Record<string, unknown>> {
  assertMcpToolAllowedForBundles(params.name, toolBundles, identity.authenticatedAgentId);

  const requiredScopes = requiredMcpToolScopes(params.name);
  if (requiredScopes.length > 0) {
    assertRequiredScopes(identity, requiredScopes);
  }

  const planningLedgerResult = await dispatchPlanningLedgerToolCall(
    params,
    dependencies,
    identity,
    {
      createToolResult,
      readObject,
      readOptionalInteger,
      readOptionalPlanningLedgerStatus,
      readOptionalString,
      readOptionalStringArray,
      readRequiredString,
    },
  );
  if (planningLedgerResult) {
    return planningLedgerResult;
  }

  const queryResult = await dispatchQueryToolCall(params, dependencies, identity, {
    createToolResult,
    readOptionalExtraContext,
    readOptionalInteger,
    readOptionalString,
    readRequiredString,
  });
  if (queryResult) {
    return queryResult;
  }

  const frontDoorResult = await dispatchFrontDoorToolCall(
    params,
    dependencies,
    identity,
    {
      createToolResult,
      readObject,
      readOptionalInteger,
      readOptionalString,
      readOptionalStringArray,
      readRequiredString,
    },
  );
  if (frontDoorResult) {
    return frontDoorResult;
  }

  const taskResult = await dispatchTaskToolCall(
    params,
    dependencies,
    identity,
    {
      createToolResult,
      readObject,
      readOptionalContext,
      readOptionalInteger,
      readOptionalString,
      readOptionalStringArray,
      readOptionalWorkerStateFilter,
      readRequiredString,
    },
  );
  if (taskResult) {
    return taskResult;
  }

  const operatorResult = await dispatchOperatorToolCall(params, dependencies, {
    createToolResult,
    readOptionalInteger,
    readOptionalString,
  });
  if (operatorResult) {
    return operatorResult;
  }

  throw new PermanentError(`Unsupported MCP tool "${params.name}".`, 404, {
    name: params.name,
  });
}
