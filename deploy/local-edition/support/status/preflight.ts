import { formatIsoTimestampSeconds } from "@datacore/workspace-tooling/time";
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_PROJECTION_MAX_AGE_SECONDS,
  PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_UNKNOWN,
  PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH,
  PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
  PREFLIGHT_UNKNOWN_REASON_MALFORMED,
  PREFLIGHT_UNKNOWN_REASON_MISSING,
  PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED,
  PREFLIGHT_UNKNOWN_REASON_STALE,
  PREFLIGHT_UNKNOWN_REASON_UNREADABLE,
  PROJECTION_CONTRACT_V1,
  PROJECTION_FILE_RELATIVE,
  PROJECTION_MAX_AGE_ENV,
  PROJECTION_PATH_ENV,
  type ExecutorCapabilityProjection,
  type ProjectionCapabilityTuple,
  type BriefingTask,
  type DispatchPreflight,
} from './contracts';

export interface ProjectionReadResult {
  readonly projection: ExecutorCapabilityProjection | undefined;
  readonly unknownReason: string | undefined;
  readonly path: string | undefined;
}

export function resolveProjectionPath(
  env: NodeJS.ProcessEnv,
  datacoreHome: string,
): string {
  const override = env[PROJECTION_PATH_ENV]?.trim();
  if (override && override.length > 0) return override;
  return join(datacoreHome, PROJECTION_FILE_RELATIVE);
}

export function resolveProjectionMaxAgeSeconds(
  env: NodeJS.ProcessEnv,
): number {
  const raw = env[PROJECTION_MAX_AGE_ENV]?.trim();
  if (!raw) return DEFAULT_PROJECTION_MAX_AGE_SECONDS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return DEFAULT_PROJECTION_MAX_AGE_SECONDS;
  }
  return parsed;
}

function normalizeProjectionAllowlistField(
  value: unknown,
): readonly string[] | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value)) return undefined;
  for (const entry of value) {
    if (typeof entry !== "string" || entry.length === 0) return undefined;
  }
  return value as readonly string[];
}

export function parseProjectionPayload(
  raw: unknown,
): { readonly projection: ExecutorCapabilityProjection } | { readonly invalid: string } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }
  const candidate = raw as Record<string, unknown>;
  const contract = candidate.contract;
  const generatedAt = candidate.generated_at;
  const source = candidate.source;
  const capabilities = candidate.capabilities;

  if (typeof contract !== "string"
    || typeof generatedAt !== "string"
    || source === null || typeof source !== "object" || Array.isArray(source)
    || !Array.isArray(capabilities)) {
    return { invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }
  const sourceObj = source as Record<string, unknown>;
  if (typeof sourceObj.coordinator_agent_id !== "string"
    || typeof sourceObj.executor_config_path !== "string") {
    return { invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }
  if (contract !== PROJECTION_CONTRACT_V1) {
    return { invalid: PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH };
  }

  const tuples: ProjectionCapabilityTuple[] = [];
  for (const entry of capabilities) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      return { invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
    }
    const cap = entry as Record<string, unknown>;
    if (typeof cap.profile_id !== "string" || typeof cap.target_agent !== "string") {
      return { invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
    }
    const projects = normalizeProjectionAllowlistField(cap.projects);
    const phases = normalizeProjectionAllowlistField(cap.phases);
    const taskTypes = normalizeProjectionAllowlistField(cap.task_types);
    const mcpToolBundles = cap.mcp_tool_bundles === undefined
      ? null
      : normalizeProjectionAllowlistField(cap.mcp_tool_bundles);
    if (
      projects === undefined
      || phases === undefined
      || taskTypes === undefined
      || mcpToolBundles === undefined
    ) {
      return { invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
    }
    tuples.push({
      phases,
      profile_id: cap.profile_id,
      ...(cap.mcp_tool_bundles === undefined ? {} : { mcp_tool_bundles: mcpToolBundles }),
      projects,
      target_agent: cap.target_agent,
      task_types: taskTypes,
    });
  }

  return {
    projection: {
      capabilities: tuples,
      contract: PROJECTION_CONTRACT_V1,
      generated_at: generatedAt,
      source: {
        coordinator_agent_id: sourceObj.coordinator_agent_id as string,
        executor_config_path: sourceObj.executor_config_path as string,
      },
    },
  };
}

export function readExecutorCapabilityProjection(
  path: string,
  maxAgeSeconds: number,
  nowMs: number,
): ProjectionReadResult {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return {
      path,
      projection: undefined,
      unknownReason: code === "ENOENT"
        ? PREFLIGHT_UNKNOWN_REASON_MISSING
        : PREFLIGHT_UNKNOWN_REASON_UNREADABLE,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { path, projection: undefined, unknownReason: PREFLIGHT_UNKNOWN_REASON_MALFORMED };
  }
  const result = parseProjectionPayload(parsed);
  if ("invalid" in result) {
    return { path, projection: undefined, unknownReason: result.invalid };
  }
  const generatedMs = Date.parse(result.projection.generated_at);
  if (!Number.isFinite(generatedMs)) {
    return { path, projection: undefined, unknownReason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }
  const ageSeconds = Math.floor((nowMs - generatedMs) / 1000);
  if (ageSeconds > maxAgeSeconds) {
    return { path, projection: undefined, unknownReason: PREFLIGHT_UNKNOWN_REASON_STALE };
  }
  return { path, projection: result.projection, unknownReason: undefined };
}

// Pure: given a parsed projection and a task identity, return ok|blocked.
// Mirrors the runtime reader's evaluator semantics across project, phase,
// task_type, and target_agent so CLI status cannot greenlight work that
// Coordinator routing would reject.
export function evaluateProjectionMatch(
  projection: ExecutorCapabilityProjection,
  task: BriefingTask,
  project: string,
): boolean {
  for (const capability of projection.capabilities) {
    if (task.assigned_to && capability.target_agent !== task.assigned_to) continue;
    if (capability.projects !== null && !capability.projects.includes(project)) continue;
    if (task.phase
      && capability.phases !== null
      && !capability.phases.includes(task.phase)) continue;
    if (capability.task_types !== null
      && (!task.task_type || !capability.task_types.includes(task.task_type))) continue;
    return true;
  }
  return false;
}

function formatProjectionVersion(generatedAt: string): string | undefined {
  const ms = Date.parse(generatedAt);
  if (!Number.isFinite(ms)) return undefined;
  return formatIsoTimestampSeconds(new Date(ms));
}

export function evaluateDispatchPreflight(
  task: BriefingTask,
  project: string,
  read: ProjectionReadResult,
  nowMs: number,
): DispatchPreflight {
  const checked_at = formatIsoTimestampSeconds(new Date(nowMs));
  if (read.projection === undefined) {
    return {
      checked_at,
      reason: read.unknownReason ?? PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED,
      status: PREFLIGHT_STATUS_UNKNOWN,
    };
  }
  const matched = evaluateProjectionMatch(read.projection, task, project);
  const projection_version = formatProjectionVersion(read.projection.generated_at);
  if (matched) {
    return {
      checked_at,
      ...(projection_version !== undefined ? { projection_version } : {}),
      status: PREFLIGHT_STATUS_OK,
    };
  }
  return {
    checked_at,
    ...(projection_version !== undefined ? { projection_version } : {}),
    reason: PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
    remediation: PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
    status: PREFLIGHT_STATUS_BLOCKED,
  };
}
