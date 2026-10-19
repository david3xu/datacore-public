import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import { isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import {
  MCP_TOOL_BUNDLES_ALL,
  mcpToolBundlesForDatacoreRoleAgent,
} from "@datacore/runtime-contracts/role-skills";

import { ConfigurationError } from "@datacore/runtime-client";
import type {
  CliExecutorProfile,
  ExecutorDispatchMode,
  ExecutorTier,
  McpToolBundle,
  SessionPolicy,
} from "./contract.js";

const RETRY_BUDGET_DEFAULT = 3;
const SESSION_POLICY_DEFAULT: SessionPolicy = "new_session";
const MCP_TOOL_BUNDLE_SET = new Set<string>(MCP_TOOL_BUNDLES_ALL);

function isMcpToolBundle(value: string): value is McpToolBundle {
  return MCP_TOOL_BUNDLE_SET.has(value);
}

function readString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigurationError(`Executor field "${field}" must be a non-empty string.`);
  }
  return value.trim();
}

function readStringArray(value: unknown, field: string, allowEmpty = true): readonly string[] {
  if (!Array.isArray(value)) {
    throw new ConfigurationError(`Executor field "${field}" must be an array of strings.`);
  }

  const normalized = value.map((entry) => readString(entry, field));
  if (!allowEmpty && normalized.length === 0) {
    throw new ConfigurationError(`Executor field "${field}" must not be empty.`);
  }
  return normalized;
}

function readOptionalStringArray(value: unknown, field: string): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  return readStringArray(value, field);
}

function readMcpToolBundles(value: unknown): readonly McpToolBundle[] {
  if (value === undefined) {
    throw new ConfigurationError(
      `Executor field "mcp_tool_bundles" must declare at least one role-scoped MCP tool bundle.`,
    );
  }

  const bundles = readStringArray(value, "mcp_tool_bundles", false);
  const supportedBundles = new Set<McpToolBundle>();
  const unsupported: string[] = [];
  for (const bundle of bundles) {
    if (isMcpToolBundle(bundle)) {
      supportedBundles.add(bundle);
    } else {
      unsupported.push(bundle);
    }
  }
  if (unsupported.length > 0) {
    throw new ConfigurationError(
      `Executor field "mcp_tool_bundles" contains unsupported bundle(s): ${unsupported.join(", ")}. Supported bundles: ${MCP_TOOL_BUNDLES_ALL.join(", ")}.`,
    );
  }

  return [...supportedBundles];
}

function readOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return readString(value, field);
}

function readPositiveInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new ConfigurationError(`Executor field "${field}" must be a positive integer.`);
  }
  return value;
}

function readSessionPolicy(value: unknown): SessionPolicy {
  if (value === undefined) {
    return SESSION_POLICY_DEFAULT;
  }

  if (value === "new_session" || value === "resume_if_possible") {
    return value;
  }

  throw new ConfigurationError(
    'Executor field "session_policy" must be "new_session" or "resume_if_possible".',
  );
}

/**
 * P1-1: read the optional tier field.
 *
 * Closed enum (only "lean" is recognized today). Absent → undefined,
 * which means "standard tier" (the default routing target). Anything
 * else throws ConfigurationError so a typo in the profile JSON fails
 * loud at startup, not on the first task that tried to use it.
 *
 * Matches the project's "single canonical value, no parsing tricks"
 * discipline — same shape as readSessionPolicy above.
 */
function readTier(value: unknown): ExecutorTier | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new ConfigurationError(
      `Executor field "tier" must be a string when present (got ${typeof value}).`,
    );
  }
  const trimmed = value.trim();
  if (trimmed === "lean") {
    return "lean";
  }
  throw new ConfigurationError(
    `Executor field "tier" must be "lean" when present (got "${trimmed}").`,
  );
}

/**
 * ADR 0027: read the optional dispatch mode.
 *
 * Closed enum. Absent means "push", which preserves existing behaviour for every
 * profile that does not opt in. Anything else throws so a typo fails loud at
 * startup rather than on the first task that tried to use it, matching readTier.
 *
 * Push and pull are mutually exclusive per dispatch, so this reader deliberately
 * offers no way to express both.
 */
function readDispatchMode(value: unknown): ExecutorDispatchMode | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new ConfigurationError(
      `Executor field "dispatch_mode" must be a string when present (got ${typeof value}).`,
    );
  }
  const trimmed = value.trim();
  if (trimmed === "push" || trimmed === "pull") {
    return trimmed;
  }
  throw new ConfigurationError(
    `Executor field "dispatch_mode" must be "push" or "pull" when present (got "${trimmed}").`,
  );
}

/**
 * Gap-10: read the optional default-routing marker.
 *
 * Strictly boolean — only literal `true` marks the profile as the
 * tie-break default for its (phase, project, task_type) match group.
 * Absent / `false` → not a default. Any non-boolean value throws
 * ConfigurationError so a typo in the profile JSON fails loud at startup,
 * not on the first ambiguous task. Same single-canonical-value discipline
 * as readTier / readSessionPolicy.
 */
function readIsDefault(value: unknown): boolean | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw new ConfigurationError(
      `Executor field "is_default" must be a boolean when present (got ${typeof value}).`,
    );
  }
  return value;
}

function normalizeCliProfile(raw: JsonObject): CliExecutorProfile {
  if (raw.mode !== "cli") {
    throw new ConfigurationError('Only executor mode "cli" is supported in Coordinator MVP.');
  }

  const sessionPolicy = readSessionPolicy(raw.session_policy);
  const mcpToolBundles = readMcpToolBundles(raw.mcp_tool_bundles);
  const workerTool = readOptionalString(raw.worker_tool, "worker_tool");

  if (sessionPolicy === "resume_if_possible" && !workerTool) {
    throw new ConfigurationError(
      'Executor field "worker_tool" is required when "session_policy" is "resume_if_possible".',
    );
  }

  if (sessionPolicy === "new_session" && workerTool) {
    throw new ConfigurationError(
      'Executor field "worker_tool" is only allowed when "session_policy" is "resume_if_possible".',
    );
  }

  return {
    command: readStringArray(raw.command, "command", false),
    envAllowlist: readStringArray(raw.env_allowlist ?? [], "env_allowlist"),
    executorId: readString(raw.executor_id, "executor_id"),
    isDefault: readIsDefault(raw.is_default),
    maxParallelism: readPositiveInteger(raw.max_parallelism, "max_parallelism"),
    mcpToolBundles,
    mode: "cli",
    phases: readOptionalStringArray(raw.phases, "phases"),
    projects: readOptionalStringArray(raw.projects, "projects"),
    retryBudget:
      raw.retry_budget === undefined
        ? RETRY_BUDGET_DEFAULT
        : readPositiveInteger(raw.retry_budget, "retry_budget"),
    dispatchMode: readDispatchMode(raw.dispatch_mode),
    sessionPolicy,
    targetAgent: readString(raw.target_agent, "target_agent"),
    taskTypes: readOptionalStringArray(raw.task_types, "task_types"),
    tier: readTier(raw.tier),
    timeoutSeconds: readPositiveInteger(raw.timeout_seconds, "timeout_seconds"),
    workerTool,
    workingDirectory:
      raw.working_directory === undefined
        ? undefined
        : readString(raw.working_directory, "working_directory"),
  };
}

function assertBundleMatchesTargetAgent(profile: CliExecutorProfile): void {
  const expected = mcpToolBundlesForDatacoreRoleAgent(profile.targetAgent);
  if (!expected) {
    throw new ConfigurationError(
      `Executor "${profile.executorId}" target_agent "${profile.targetAgent}" has no known MCP tool bundle grant mapping.`,
    );
  }

  const unexpected = profile.mcpToolBundles.filter((bundle) => !expected.includes(bundle));
  if (unexpected.length > 0) {
    throw new ConfigurationError(
      `Executor "${profile.executorId}" declares mcp_tool_bundles [${profile.mcpToolBundles.join(", ")}] but target_agent "${profile.targetAgent}" is expected to have [${expected.join(", ")}].`,
    );
  }
}

function assertReviewerIsolation(profiles: readonly CliExecutorProfile[]): void {
  const implementationByAgent = new Map<string, CliExecutorProfile>();
  for (const profile of profiles) {
    if (
      profile.phases?.includes("implementation") &&
      !implementationByAgent.has(profile.targetAgent)
    ) {
      implementationByAgent.set(profile.targetAgent, profile);
    }
  }

  for (const reviewProfile of profiles) {
    if (!reviewProfile.phases?.includes("review")) continue;
    const implementationProfile = implementationByAgent.get(reviewProfile.targetAgent);
    if (implementationProfile) {
      throw new ConfigurationError(
        `Review-phase executor "${reviewProfile.executorId}" cannot target the same agent as implementation-phase executor "${implementationProfile.executorId}".`,
      );
    }
  }
}

export function loadExecutorProfiles(configPath: string): readonly CliExecutorProfile[] {
  const resolvedPath = resolvePath(configPath);
  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(resolvedPath, "utf8"));
  } catch (error) {
    const message = errorMessageOrFallback(error, "unknown parse failure");
    throw new ConfigurationError(`Failed to read executor config "${resolvedPath}": ${message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new ConfigurationError("Executor config must be a JSON array of CLI profiles.");
  }

  if (parsed.length === 0) {
    throw new ConfigurationError("Executor config must contain at least one profile.");
  }

  const profiles = parsed.map((entry, index) => {
    if (!isJsonObject(entry)) {
      throw new ConfigurationError(`Executor profile at index ${index} must be a JSON object.`);
    }
    return normalizeCliProfile(entry);
  });
  for (const profile of profiles) {
    assertBundleMatchesTargetAgent(profile);
  }
  assertReviewerIsolation(profiles);
  return profiles;
}
