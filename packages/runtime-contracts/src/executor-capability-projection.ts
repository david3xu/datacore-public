export const PROJECTION_CONTRACT_V1 = "executor_capability_projection_v1";
export const DEFAULT_PROJECTION_PATH =
  "/var/lib/datacore/coordinator/executor-capability-projection.json";
export const PROJECTION_FILE_RELATIVE = "coordinator/executor-capability-projection.json";
export const DEFAULT_PROJECTION_MAX_AGE_SECONDS = 86400;
export const PROJECTION_PATH_ENV = "DATACORE_EXECUTOR_CAPABILITY_PROJECTION_PATH";
export const PROJECTION_MAX_AGE_ENV =
  "DATACORE_EXECUTOR_CAPABILITY_PROJECTION_MAX_AGE_SECONDS";

export const PREFLIGHT_STATUS_OK = "ok";
export const PREFLIGHT_STATUS_BLOCKED = "blocked";
export const PREFLIGHT_STATUS_UNKNOWN = "unknown";

export const PREFLIGHT_STATUSES_ALL = [
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_UNKNOWN,
] as const;

export type PreflightStatus = typeof PREFLIGHT_STATUSES_ALL[number];

export const PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED =
  "executor capability projection path is not configured";
export const PREFLIGHT_UNKNOWN_REASON_MISSING =
  "executor capability projection file not found at the configured path";
export const PREFLIGHT_UNKNOWN_REASON_UNREADABLE =
  "executor capability projection file could not be read";
export const PREFLIGHT_UNKNOWN_REASON_MALFORMED =
  "executor capability projection file is not valid JSON";
export const PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE =
  "executor capability projection has an unexpected schema shape";
export const PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH =
  "executor capability projection has an unsupported contract version";
export const PREFLIGHT_UNKNOWN_REASON_STALE =
  "executor capability projection is stale beyond the freshness threshold";

// Table-transport reasons (ADR 0026). Deliberately distinct from the file
// reasons above rather than reused: the remediation for a file problem tells an
// operator to check a filesystem path, which stops being authoritative once the
// projection lives in Runtime. Overloading the file reasons would send an
// operator to inspect a path that no longer explains the failure.
export const PREFLIGHT_UNKNOWN_REASON_TABLE_EMPTY =
  "no executor capability projection has been published to Runtime";
export const PREFLIGHT_UNKNOWN_REASON_TABLE_UNAVAILABLE =
  "Runtime could not read the stored executor capability projection";
export const PREFLIGHT_UNKNOWN_REMEDIATION_TABLE_EMPTY =
  "start Coordinator so it publishes its executor-capability projection to Runtime, then retry wake_worker";
export const PREFLIGHT_UNKNOWN_REMEDIATION_TABLE_UNAVAILABLE =
  "check Runtime storage health, then retry wake_worker once the stored executor-capability projection can be read";

export const PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY =
  "no executor profile in the current capability projection matches this task";
export const PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY =
  "edit the Coordinator executor configuration so a profile matches the task's project, phase, task_type, and target_agent, then restart Coordinator";
export const PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION =
  "refresh the Coordinator executor-capability projection, then retry wake_worker after projection_version advances";
export const PREFLIGHT_UNKNOWN_REMEDIATION_PROJECTION_UNAVAILABLE =
  "restore the Coordinator executor-capability projection path, then retry wake_worker once Runtime can read a fresh projection";

export interface ExecutorCapabilityTuple {
  readonly profile_id: string;
  readonly target_agent: string;
  readonly mcp_tool_bundles?: readonly string[] | null;
  readonly projects: readonly string[] | null;
  readonly phases: readonly string[] | null;
  readonly task_types: readonly string[] | null;
}

export interface ExecutorCapabilityProjectionSource {
  readonly coordinator_agent_id: string;
  readonly executor_config_path: string;
}

export interface ExecutorCapabilityProjection {
  readonly contract: typeof PROJECTION_CONTRACT_V1;
  readonly generated_at: string;
  readonly source: ExecutorCapabilityProjectionSource;
  readonly capabilities: readonly ExecutorCapabilityTuple[];
}
