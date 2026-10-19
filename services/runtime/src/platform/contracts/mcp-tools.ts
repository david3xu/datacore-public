import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import type { ValidateFunction } from "ajv";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { createSchemaValidator } from "@datacore/runtime-contracts/schema-validation";
import {
  MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR,
  MCP_TOOL_BUNDLE_FRONT_DOOR,
  MCP_TOOL_BUNDLE_GRAPH_SPECIALIST,
  MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
  MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
  MCP_TOOL_BUNDLE_MEMORY_SPECIALIST,
  MCP_TOOL_BUNDLE_REVIEW_WORKER,
  MCP_TOOL_BUNDLES_ALL,
  mcpToolBundlesForDatacoreRoleAgent,
  type McpToolBundle,
} from "@datacore/runtime-contracts/role-skills";
import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";

import type { AgentScope, AuthenticatedRequestIdentity } from "../identity/index.js";
import { ConfigurationError, PermanentError, isDatacoreError } from "../errors/index.js";
import { resolveRuntimeAsset } from "../runtime-assets.js";
import { assertSchema, type JsonSchema } from "./schema-validation.js";

export type { McpToolBundle };

interface RawToolContract {
  readonly description: unknown;
  readonly input_schema: unknown;
  readonly name: unknown;
  readonly output_schema: unknown;
}

interface McpToolContract {
  readonly description: string;
  readonly inputSchema: JsonSchema;
  readonly name: string;
  readonly outputSchema: JsonSchema;
}

export const MCP_TOOL_BUNDLE_HEADER = "x-datacore-mcp-tool-bundle";

const MCP_TOOL_BUNDLE = {
  coordinatorOperator: MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR,
  frontDoor: MCP_TOOL_BUNDLE_FRONT_DOOR,
  graphSpecialist: MCP_TOOL_BUNDLE_GRAPH_SPECIALIST,
  implementationWorker: MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
  lifecycleOperator: MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
  memorySpecialist: MCP_TOOL_BUNDLE_MEMORY_SPECIALIST,
  reviewWorker: MCP_TOOL_BUNDLE_REVIEW_WORKER,
} as const;

const TOOL_FILES = runtimeMcp.RUNTIME_MCP_TOOLS_ALL.map((name) => `${name}.json`);

const MCP_TOOL_SCOPE_TABLE: Record<string, readonly AgentScope[]> = {
  [runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT]: ["events:write"],
  [runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT]: ["events:write"],
  [runtimeMcp.MCP_TOOL_CLAIM_TASK]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_CONTINUE_TASK]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_EXPLAIN_TASK_BLOCKERS]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_FRONT_DOOR_BRIEFING]: ["events:read", "facts:read", "tasks:read"],
  [runtimeMcp.MCP_TOOL_FRONT_DOOR_HEALTH_OF]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_FRONT_DOOR_NEXT_ACTION_OF]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_CLOSE_HANDOFF_OF]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_PREPARE_CLOSE_TRANSITION]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_PREPARE_EXECUTION_TRANSITION]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_PROJECT_NEXT_WORK_SET]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_PROJECT_STAFFING_DASHBOARD]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_PROJECT_WORKFLOW_QUEUE]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_REVIEW_HANDOFF_EVIDENCE]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_RESUME_REWORK_FLOW]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_PREPARE_REVIEW_FLOW]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_REVIEW_HANDOFF_OF]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_SHAPE_TASK_FOR_EXECUTION]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_GET_FACTS]: ["facts:read"],
  [runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_EVENTS]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_GAPS]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_HISTORY]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_NEIGHBORHOOD]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_SNAPSHOT]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_MEMORY_COMPRESSION_CANDIDATES]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_PLANNING_LEDGERS]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_QUESTIONS]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_TASKS]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_GET_TASK_TEAM_STATE]: ["tasks:read"],
  [runtimeMcp.MCP_TOOL_GET_WORKERS]: ["events:read"],
  [runtimeMcp.MCP_TOOL_GET_WORKFLOW_TEMPLATES]: ["events:read"],
  [runtimeMcp.MCP_TOOL_INSTANTIATE_TEMPLATE]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_CREATE_PLANNING_LEDGER]: ["events:write"],
  [runtimeMcp.MCP_TOOL_REVISE_PLANNING_LEDGER]: ["events:write"],
  [runtimeMcp.MCP_TOOL_LINK_PLANNING_LEDGER]: ["events:write"],
  [runtimeMcp.MCP_TOOL_CLOSE_PLANNING_LEDGER]: ["events:write"],
  [runtimeMcp.MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER]: ["events:read", "events:write", "tasks:write"],
  [runtimeMcp.MCP_TOOL_LOG_EVENT]: ["events:write"],
  [runtimeMcp.MCP_TOOL_RECORD_REVIEW_VERDICT]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_RECONCILE_REVIEW_TASK]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_REGISTER_PROJECT_GRAPH]: ["events:write"],
  [runtimeMcp.MCP_TOOL_REQUEST_TASK_ACTION]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_RELEASE_TASK_CLAIM]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_REQUEST_REWORK]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_SEARCH]: ["events:read"],
  [runtimeMcp.MCP_TOOL_SEND_TO_REVIEW]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_START_LIFECYCLE_WORK]: ["events:read", "events:write", "tasks:write"],
  [runtimeMcp.MCP_TOOL_START_TASK]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_UPDATE_TASK]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_WAKE_WORKER]: ["tasks:write"],
  [runtimeMcp.MCP_TOOL_WARM_START]: ["events:read"],
};

const MCP_TOOL_BUNDLE_TABLE: Record<McpToolBundle, readonly string[]> = {
  [MCP_TOOL_BUNDLE.frontDoor]: [
    runtimeMcp.MCP_TOOL_CLOSE_HANDOFF_OF,
    runtimeMcp.MCP_TOOL_CLOSE_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_CREATE_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_EXPLAIN_TASK_BLOCKERS,
    runtimeMcp.MCP_TOOL_FRONT_DOOR_BRIEFING,
    runtimeMcp.MCP_TOOL_FRONT_DOOR_HEALTH_OF,
    runtimeMcp.MCP_TOOL_FRONT_DOOR_NEXT_ACTION_OF,
    runtimeMcp.MCP_TOOL_GET_PLANNING_LEDGERS,
    runtimeMcp.MCP_TOOL_GET_QUESTIONS,
    runtimeMcp.MCP_TOOL_GET_TASKS,
    runtimeMcp.MCP_TOOL_GET_TASK_TEAM_STATE,
    runtimeMcp.MCP_TOOL_GET_WORKERS,
    runtimeMcp.MCP_TOOL_LINK_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_LOG_EVENT,
    runtimeMcp.MCP_TOOL_PREPARE_CLOSE_TRANSITION,
    runtimeMcp.MCP_TOOL_PREPARE_EXECUTION_TRANSITION,
    runtimeMcp.MCP_TOOL_PREPARE_REVIEW_FLOW,
    runtimeMcp.MCP_TOOL_PROJECT_NEXT_WORK_SET,
    runtimeMcp.MCP_TOOL_PROJECT_STAFFING_DASHBOARD,
    runtimeMcp.MCP_TOOL_PROJECT_WORKFLOW_QUEUE,
    runtimeMcp.MCP_TOOL_REQUEST_TASK_ACTION,
    runtimeMcp.MCP_TOOL_RESUME_REWORK_FLOW,
    runtimeMcp.MCP_TOOL_REVISE_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_SEARCH,
    runtimeMcp.MCP_TOOL_SHAPE_TASK_FOR_EXECUTION,
    runtimeMcp.MCP_TOOL_START_LIFECYCLE_WORK,
    runtimeMcp.MCP_TOOL_WAKE_WORKER,
    runtimeMcp.MCP_TOOL_WARM_START,
  ],
  [MCP_TOOL_BUNDLE.implementationWorker]: [
    runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT,
    runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT,
    runtimeMcp.MCP_TOOL_GET_FACTS,
    runtimeMcp.MCP_TOOL_GET_QUESTIONS,
    runtimeMcp.MCP_TOOL_GET_TASKS,
    runtimeMcp.MCP_TOOL_GET_TASK_TEAM_STATE,
    runtimeMcp.MCP_TOOL_LOG_EVENT,
    runtimeMcp.MCP_TOOL_SEARCH,
    runtimeMcp.MCP_TOOL_SEND_TO_REVIEW,
    runtimeMcp.MCP_TOOL_UPDATE_TASK,
    runtimeMcp.MCP_TOOL_WARM_START,
  ],
  [MCP_TOOL_BUNDLE.lifecycleOperator]: [
    runtimeMcp.MCP_TOOL_CLOSE_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_CLOSE_HANDOFF_OF,
    runtimeMcp.MCP_TOOL_CONTINUE_TASK,
    runtimeMcp.MCP_TOOL_EXPLAIN_TASK_BLOCKERS,
    runtimeMcp.MCP_TOOL_FRONT_DOOR_HEALTH_OF,
    runtimeMcp.MCP_TOOL_FRONT_DOOR_NEXT_ACTION_OF,
    runtimeMcp.MCP_TOOL_GET_PLANNING_LEDGERS,
    runtimeMcp.MCP_TOOL_GET_TASKS,
    runtimeMcp.MCP_TOOL_GET_TASK_TEAM_STATE,
    runtimeMcp.MCP_TOOL_GET_WORKERS,
    runtimeMcp.MCP_TOOL_LINK_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_LOG_EVENT,
    runtimeMcp.MCP_TOOL_RECORD_REVIEW_VERDICT,
    runtimeMcp.MCP_TOOL_RECONCILE_REVIEW_TASK,
    runtimeMcp.MCP_TOOL_REQUEST_TASK_ACTION,
    runtimeMcp.MCP_TOOL_REVIEW_HANDOFF_EVIDENCE,
    runtimeMcp.MCP_TOOL_REVIEW_HANDOFF_OF,
    runtimeMcp.MCP_TOOL_REVISE_PLANNING_LEDGER,
    runtimeMcp.MCP_TOOL_START_LIFECYCLE_WORK,
    runtimeMcp.MCP_TOOL_UPDATE_TASK,
    runtimeMcp.MCP_TOOL_WAKE_WORKER,
  ],
  [MCP_TOOL_BUNDLE.reviewWorker]: [
    runtimeMcp.MCP_TOOL_GET_FACTS,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_EVENTS,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_GAPS,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_HISTORY,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_NEIGHBORHOOD,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_SNAPSHOT,
    runtimeMcp.MCP_TOOL_GET_TASKS,
    runtimeMcp.MCP_TOOL_GET_TASK_TEAM_STATE,
    runtimeMcp.MCP_TOOL_RECORD_REVIEW_VERDICT,
    runtimeMcp.MCP_TOOL_REQUEST_REWORK,
    runtimeMcp.MCP_TOOL_REVIEW_HANDOFF_EVIDENCE,
    runtimeMcp.MCP_TOOL_REVIEW_HANDOFF_OF,
    runtimeMcp.MCP_TOOL_SEARCH,
    runtimeMcp.MCP_TOOL_UPDATE_TASK,
  ],
  [MCP_TOOL_BUNDLE.coordinatorOperator]: [
    runtimeMcp.MCP_TOOL_CLAIM_TASK,
    runtimeMcp.MCP_TOOL_CONTINUE_TASK,
    runtimeMcp.MCP_TOOL_EXPLAIN_TASK_BLOCKERS,
    runtimeMcp.MCP_TOOL_GET_TASKS,
    runtimeMcp.MCP_TOOL_GET_TASK_TEAM_STATE,
    runtimeMcp.MCP_TOOL_GET_WORKERS,
    runtimeMcp.MCP_TOOL_PROJECT_STAFFING_DASHBOARD,
    runtimeMcp.MCP_TOOL_PROJECT_WORKFLOW_QUEUE,
    runtimeMcp.MCP_TOOL_RELEASE_TASK_CLAIM,
    runtimeMcp.MCP_TOOL_REQUEST_TASK_ACTION,
    runtimeMcp.MCP_TOOL_WAKE_WORKER,
    runtimeMcp.MCP_TOOL_WORKER_SESSION_EVICT_STALE,
  ],
  [MCP_TOOL_BUNDLE.graphSpecialist]: [
    runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT,
    runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_EVENTS,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_GAPS,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_HISTORY,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_NEIGHBORHOOD,
    runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_SNAPSHOT,
    runtimeMcp.MCP_TOOL_REGISTER_PROJECT_GRAPH,
  ],
  [MCP_TOOL_BUNDLE.memorySpecialist]: [
    runtimeMcp.MCP_TOOL_GET_FACTS,
    runtimeMcp.MCP_TOOL_GET_MEMORY_COMPRESSION_CANDIDATES,
    runtimeMcp.MCP_TOOL_GET_QUESTIONS,
    runtimeMcp.MCP_TOOL_GET_TASKS,
    runtimeMcp.MCP_TOOL_GET_TASK_TEAM_STATE,
    runtimeMcp.MCP_TOOL_LOG_EVENT,
    runtimeMcp.MCP_TOOL_MEMORY_COMPRESS,
    runtimeMcp.MCP_TOOL_SEARCH,
    runtimeMcp.MCP_TOOL_UPDATE_TASK,
    runtimeMcp.MCP_TOOL_WARM_START,
  ],
};

const MCP_TOOL_BUNDLE_SET = new Set<string>(MCP_TOOL_BUNDLES_ALL);

function readToolContractFile(filename: string): RawToolContract {
  const path = resolvePath(resolveRuntimeAsset(import.meta.url, "contracts"), "mcp", filename);
  return JSON.parse(readFileSync(path, "utf8")) as RawToolContract;
}

function readSchema(value: unknown, field: string): JsonSchema {
  if (!isJsonObject(value)) {
    throw new Error(`MCP contract field "${field}" must be a JSON object.`);
  }

  return value as JsonSchema;
}

function normalizeToolContract(filename: string): McpToolContract {
  const raw = readToolContractFile(filename);

  if (typeof raw.name !== "string" || !raw.name.trim()) {
    throw new Error(`MCP contract "${filename}" is missing a valid tool name.`);
  }

  if (typeof raw.description !== "string" || !raw.description.trim()) {
    throw new Error(`MCP contract "${filename}" is missing a valid description.`);
  }

  return {
    description: raw.description.trim(),
    inputSchema: readSchema(raw.input_schema, "input_schema"),
    name: raw.name.trim(),
    outputSchema: readSchema(raw.output_schema, "output_schema"),
  };
}

const contractList = TOOL_FILES.map(normalizeToolContract);
const contractMap = new Map(contractList.map((contract) => [contract.name, contract]));
const validatorFactory = createSchemaValidator();
const inputValidators = new Map<string, ValidateFunction<unknown>>(
  contractList.map((contract) => [contract.name, validatorFactory.compile(contract.inputSchema)]),
);

export const MCP_TOOL_CONTRACTS: readonly McpToolContract[] = contractList;

function orderedUniqueToolNames(requested: ReadonlySet<string>): readonly string[] {
  return runtimeMcp.RUNTIME_MCP_TOOLS_ALL.filter((name) => requested.has(name));
}

function toolNamesForBundles(bundles: readonly McpToolBundle[] | undefined): readonly string[] {
  if (!bundles) {
    return runtimeMcp.RUNTIME_MCP_TOOLS_ALL;
  }

  const requested = new Set<string>();
  for (const bundle of bundles) {
    for (const name of MCP_TOOL_BUNDLE_TABLE[bundle]) requested.add(name);
  }
  return orderedUniqueToolNames(requested);
}

export function readMcpToolBundlesHeader(value: string | null): readonly McpToolBundle[] | undefined {
  if (!value || !value.trim()) {
    return undefined;
  }

  const bundles = value.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (bundles.length === 0) {
    return undefined;
  }

  const unsupported = bundles.filter((bundle) => !MCP_TOOL_BUNDLE_SET.has(bundle));
  if (unsupported.length > 0) {
    throw new ConfigurationError("Unsupported MCP tool bundle.", 422, {
      parameter: MCP_TOOL_BUNDLE_HEADER,
      supported_bundles: [...MCP_TOOL_BUNDLES_ALL],
      unsupported_bundles: unsupported,
    });
  }

  return [...new Set(bundles)] as readonly McpToolBundle[];
}

export function mcpToolContractsForBundles(
  bundles: readonly McpToolBundle[] | undefined,
): readonly McpToolContract[] {
  const allowed = new Set(toolNamesForBundles(bundles));
  return MCP_TOOL_CONTRACTS.filter((contract) => allowed.has(contract.name));
}

function defaultMcpToolBundlesForIdentity(
  identity: AuthenticatedRequestIdentity,
): readonly McpToolBundle[] | undefined {
  if (identity.legacyShared || identity.scopes.includes("admin")) {
    return undefined;
  }

  return mcpToolBundlesForDatacoreRoleAgent(identity.effectiveAgentId) ?? [];
}

export function resolveMcpToolBundlesForIdentity(input: {
  readonly identity?: AuthenticatedRequestIdentity;
  readonly requestedBundles?: readonly McpToolBundle[];
}): readonly McpToolBundle[] | undefined {
  if (!input.identity) {
    return input.requestedBundles;
  }

  const granted = defaultMcpToolBundlesForIdentity(input.identity);
  if (!input.requestedBundles || input.requestedBundles.length === 0) {
    return granted;
  }

  if (!granted) {
    return input.requestedBundles;
  }

  const grantedSet = new Set(granted);
  const unauthorized = input.requestedBundles.filter((bundle) => !grantedSet.has(bundle));
  if (unauthorized.length > 0) {
    throw new PermanentError("Authenticated agent is not granted the requested MCP tool bundle.", 403, {
      authenticated_agent_id: input.identity.authenticatedAgentId,
      granted_tool_bundles: granted,
      remediation: {
        action_required:
          "Select one of the granted MCP tool bundles, or refresh/recreate the agent token for an identity that is allowed to use the requested bundle.",
        authenticated_agent_id: input.identity.authenticatedAgentId,
        granted_tool_bundles: granted,
        remediation_kind: "mcp_tool_bundle_grant_required",
        requested_tool_bundles: input.requestedBundles,
        unauthorized_tool_bundles: unauthorized,
      },
      requested_tool_bundles: input.requestedBundles,
      unauthorized_tool_bundles: unauthorized,
    });
  }

  return input.requestedBundles;
}

export function assertMcpToolAllowedForBundles(
  name: string,
  bundles: readonly McpToolBundle[] | undefined,
  identityAgentId: string,
): void {
  if (!bundles) {
    return;
  }

  const allowed = new Set(toolNamesForBundles(bundles));
  if (allowed.has(name)) {
    return;
  }

  // Name the bundles that actually grant this tool. The message used to say
  // "switch to a write-capable lifecycle/operator identity", which is circular
  // when the caller already IS the lifecycle operator, and simply wrong when no
  // bundle grants the tool at all -- both true of start_task, which sent an
  // operator round the loop twice on 2026-08-26 before anyone checked the grants.
  const grantingBundles = MCP_TOOL_BUNDLES_ALL.filter((candidate) =>
    toolNamesForBundles([candidate]).includes(name),
  );
  const actionRequired = grantingBundles.length === 0
    ? `No MCP tool bundle grants "${name}", so no identity can call it and switching identity will not help. `
      + "Either the tool is not meant to be reachable over MCP, or a bundle needs to be widened to include it -- "
      + "that is a product decision, not a caller mistake."
    : `"${name}" is granted by: ${grantingBundles.join(", ")}. `
      + "Call as an identity that already holds one of those bundles, or request one for this identity.";

  throw new PermanentError("Authenticated agent is not granted this MCP tool bundle action.", 403, {
    authenticated_agent_id: identityAgentId,
    remediation: {
      action_required: actionRequired,
      granting_tool_bundles: grantingBundles,
      authenticated_agent_id: identityAgentId,
      current_tool_bundles: bundles,
      remediation_kind: "mcp_tool_action_grant_required",
      requested_tool: name,
    },
    requested_tool: name,
    tool_bundles: bundles,
  });
}

function evidenceRemediation(): Record<string, unknown> {
  return {
    action_required:
      "Send evidence and required_evidence fields as arrays of non-empty strings, not objects or nested records.",
    allowed_shape: {
      context: {
        evidence: ["string"],
      },
      evidence: ["string"],
      required_evidence: ["string"],
    },
    example: {
      context: {
        evidence: [
          "code_change: services/runtime/src/transport/mcp/mcp-helpers.ts",
          "test_output: bun test tests/platform/tasks-lifecycle.test.ts ... 0 fail",
        ],
      },
      evidence: ["review: approved after checking remediation fields"],
      required_evidence: ["code_change", "test_output"],
    },
    remediation_kind: "evidence_array_strings_required",
  };
}

function remediationForToolArgumentError(
  detail: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const field = typeof detail?.field === "string" ? detail.field : undefined;
  if (
    field === "evidence" ||
    field?.startsWith("evidence.") ||
    field === "required_evidence" ||
    field?.startsWith("required_evidence.") ||
    field === "evidence_required" ||
    field?.startsWith("evidence_required.")
  ) {
    return evidenceRemediation();
  }

  return undefined;
}

export function assertValidMcpToolArguments(name: string, argumentsValue: unknown): void {
  const validator = inputValidators.get(name);
  if (!validator) {
    throw new PermanentError(`Unsupported MCP tool "${name}".`, 404, {
      name,
    });
  }

  try {
    assertSchema(
      validator,
      argumentsValue,
      `Arguments for MCP tool "${name}" do not match the published schema.`,
    );
  } catch (error) {
    if (isDatacoreError(error)) {
      const remediation = remediationForToolArgumentError(error.detail);
      if (remediation) {
        throw new ConfigurationError(error.message, error.status, {
          ...error.detail,
          remediation,
        });
      }
    }

    throw error;
  }
}

export function requiredMcpToolScopes(name: string): readonly AgentScope[] {
  return MCP_TOOL_SCOPE_TABLE[name] ?? [];
}

/**
 * Compute the deduplicated union of scopes required to call every tool
 * in the given MCP tool bundles. Used by the install script to derive
 * agent-token scopes for role-bound identities (e.g. local-worker for
 * implementation_worker, coordinator-main for coordinator_operator)
 * directly from the canonical tool→bundle→scope mapping in this file,
 * instead of hand-typing the scope set in a second location that can
 * drift.
 *
 * `bundles` must be a non-empty array. Passing undefined or an empty
 * array throws ConfigurationError: this is a privilege-relevant helper
 * and an empty bundle list almost certainly means "the caller forgot
 * to pass a bundle", not "grant zero scopes". The function would
 * silently degrade to zero-scope tokens otherwise — easy to miss in
 * review and produces unauthenticated-looking failures at runtime.
 */
export function requiredMcpToolScopesForBundles(
  bundles: readonly McpToolBundle[],
): readonly AgentScope[] {
  if (bundles.length === 0) {
    throw new ConfigurationError(
      "requiredMcpToolScopesForBundles requires at least one bundle.",
      422,
      { parameter: "bundles" },
    );
  }
  const toolNames = toolNamesForBundles(bundles);
  const scopes = new Set<AgentScope>();
  for (const tool of toolNames) {
    for (const scope of requiredMcpToolScopes(tool)) {
      scopes.add(scope);
    }
  }
  return [...scopes].sort();
}
