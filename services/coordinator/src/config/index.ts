import { readOptionalString as readTrimmedOptionalString } from "@datacore/lifecycle-vocabulary";
import {
  normalizeOptionalRuntimeCaCertPath,
  parseRuntimeUrl,
  readOptionalPositiveInteger,
  readRequiredPositiveInteger,
  readRequiredConfigString,
} from "@datacore/runtime-client/config";

import { ConfigurationError } from "@datacore/runtime-client";

/**
 * Default for DATACORE_REWORK_ITERATION_LIMIT: a rework chain stops at a design
 * task once its depth exceeds this. Before 2026-09-25 the limit was unset by
 * default, meaning unlimited, so a reviewer that kept requesting rework
 * produced tasks forever.
 */
export const DEFAULT_REWORK_ITERATION_LIMIT = 3;

export interface CoordinatorConfig {
  readonly coordinatorAgentId?: string;
  readonly dispatchFilterPath?: string;
  readonly executorCapabilityProjectionPath?: string;
  readonly executorConfigPath?: string;
  readonly httpPort: number;
  readonly memoryCompressionSchedulerAssignedTo?: string;
  readonly memoryCompressionSchedulerEnabled: boolean;
  readonly memoryCompressionSchedulerIntervalMs: number;
  readonly memoryCompressionSchedulerLimit: number;
  readonly memoryCompressionSchedulerMemoryKind?: string;
  readonly memoryCompressionSchedulerOriginSessionId?: string;
  readonly memoryCompressionSchedulerPhase?: string;
  readonly memoryCompressionSchedulerRedactionState?: string;
  readonly memoryCompressionSchedulerSource?: string;
  readonly memoryCompressionSchedulerTaskId?: string;
  readonly memoryCompressionSchedulerType?: string;
  readonly pollIntervalMs: number;
  readonly runtimeBearerToken: string;
  readonly runtimeCaCertPath?: string;
  readonly runtimeProjectScope: string;
  readonly runtimeUrl: string;
  readonly taskBackoffMaxMs: number;
  readonly taskLeaseSeconds: number;
  readonly taskScanLimit: number;
  readonly workerSessionStalenessAfterSeconds: number;
  readonly workerSessionStalenessDetectorEnabled: boolean;
  readonly workerSessionStalenessScanLimit: number;
  readonly workerSessionWatchdogEnabled: boolean;
  readonly workerSessionWatchdogMaxAttempts: number;
  readonly workerSessionWatchdogScanLimit: number;
  readonly coordinationEscalationWatchdogEnabled: boolean;
  readonly coordinationEscalationWatchdogMaxAttempts: number;
  readonly coordinationEscalationWatchdogScanLimit: number;
  readonly coordinationRecoveryWatchdogEnabled: boolean;
  readonly coordinationRecoveryWatchdogMaxAttempts: number;
  readonly coordinationRecoveryWatchdogScanLimit: number;
  readonly reviewAutoDispatcherEnabled: boolean;
  readonly reviewAutoDispatcherScanLimit: number;
  /**
   * Wave-1 Gap 5: max rework cycles per implementation task before
   * review follow-through escalates to a design task. Unset = unlimited.
   */
  readonly reworkIterationLimit?: number;
}

function rejectLegacyRuntimeProject(env: NodeJS.ProcessEnv): void {
  const legacyProject = env.DATACORE_RUNTIME_PROJECT?.trim();
  if (legacyProject) {
    throw new ConfigurationError(
      "DATACORE_RUNTIME_PROJECT is not a Coordinator service-scope setting. Use DATACORE_COORDINATOR_PROJECT_SCOPE for polling/list scope and pass work project explicitly at the task/event boundary.",
    );
  }
}

function readOptionalNonNegativeInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  defaultValue: number,
): number {
  const raw = env[key]?.trim();
  if (!raw) {
    return defaultValue;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new ConfigurationError(`${key} must be a non-negative integer.`);
  }
  return parsed;
}

function readOptionalString(env: NodeJS.ProcessEnv, key: string): string | undefined {
  return readTrimmedOptionalString(env[key]);
}

function readOptionalBoolean(
  env: NodeJS.ProcessEnv,
  key: string,
  defaultValue: boolean,
): boolean {
  const raw = env[key]?.trim().toLowerCase();
  if (!raw) {
    return defaultValue;
  }
  if (["1", "true", "yes", "on"].includes(raw)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(raw)) {
    return false;
  }
  throw new ConfigurationError(`${key} must be a boolean value.`);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CoordinatorConfig {
  rejectLegacyRuntimeProject(env);
  const runtimeUrl = parseRuntimeUrl(readRequiredConfigString(env, "DATACORE_RUNTIME_URL"));
  return {
    coordinatorAgentId: readOptionalString(env, "DATACORE_COORDINATOR_AGENT_ID"),
    dispatchFilterPath: readOptionalString(env, "DATACORE_DISPATCH_FILTER_PATH"),
    executorCapabilityProjectionPath: readOptionalString(
      env,
      "DATACORE_EXECUTOR_CAPABILITY_PROJECTION_PATH",
    ),
    executorConfigPath: readOptionalString(env, "DATACORE_EXECUTOR_CONFIG_PATH"),
    httpPort: readRequiredPositiveInteger(env, "DATACORE_HTTP_PORT"),
    memoryCompressionSchedulerAssignedTo: readOptionalString(
      env,
      "DATACORE_MEMORY_COMPRESSION_TASK_ASSIGNED_TO",
    ),
    memoryCompressionSchedulerEnabled: readOptionalBoolean(
      env,
      "DATACORE_MEMORY_COMPRESSION_SCHEDULER_ENABLED",
      false,
    ),
    memoryCompressionSchedulerIntervalMs:
      readOptionalNonNegativeInteger(
        env,
        "DATACORE_MEMORY_COMPRESSION_SCHEDULER_INTERVAL_SECONDS",
        0,
      ) * 1000,
    memoryCompressionSchedulerLimit: readOptionalPositiveInteger(
      env,
      "DATACORE_MEMORY_COMPRESSION_SCHEDULER_LIMIT",
      20,
    ),
    memoryCompressionSchedulerMemoryKind: readOptionalString(
      env,
      "DATACORE_MEMORY_COMPRESSION_MEMORY_KIND",
    ),
    memoryCompressionSchedulerOriginSessionId: readOptionalString(
      env,
      "DATACORE_MEMORY_COMPRESSION_ORIGIN_SESSION_ID",
    ),
    memoryCompressionSchedulerPhase: readOptionalString(
      env,
      "DATACORE_MEMORY_COMPRESSION_PHASE",
    ),
    memoryCompressionSchedulerRedactionState: readOptionalString(
      env,
      "DATACORE_MEMORY_COMPRESSION_REDACTION_STATE",
    ),
    memoryCompressionSchedulerSource: readOptionalString(
      env,
      "DATACORE_MEMORY_COMPRESSION_SOURCE",
    ),
    memoryCompressionSchedulerTaskId: readOptionalString(
      env,
      "DATACORE_MEMORY_COMPRESSION_TASK_ID",
    ),
    memoryCompressionSchedulerType: readOptionalString(
      env,
      "DATACORE_MEMORY_COMPRESSION_TYPE",
    ),
    pollIntervalMs:
      readOptionalPositiveInteger(env, "DATACORE_POLL_INTERVAL_SECONDS", 10) * 1000,
    runtimeBearerToken: readRequiredConfigString(env, "DATACORE_RUNTIME_BEARER_TOKEN"),
    runtimeCaCertPath: normalizeOptionalRuntimeCaCertPath(
      runtimeUrl,
      readOptionalString(env, "DATACORE_RUNTIME_CA_CERT_PATH"),
    ),
    runtimeProjectScope: readRequiredConfigString(env, "DATACORE_COORDINATOR_PROJECT_SCOPE"),
    runtimeUrl,
    taskBackoffMaxMs:
      readOptionalPositiveInteger(env, "DATACORE_TASK_BACKOFF_MAX_SECONDS", 60) * 1000,
    taskLeaseSeconds: readOptionalPositiveInteger(env, "DATACORE_TASK_LEASE_SECONDS", 900),
    taskScanLimit: readOptionalPositiveInteger(env, "DATACORE_TASK_SCAN_LIMIT", 100),
    workerSessionStalenessAfterSeconds: readOptionalPositiveInteger(
      env,
      "DATACORE_WORKER_SESSION_STALENESS_AFTER_SECONDS",
      3600,
    ),
    workerSessionStalenessDetectorEnabled: readOptionalBoolean(
      env,
      "DATACORE_WORKER_SESSION_STALENESS_DETECTOR_ENABLED",
      false,
    ),
    workerSessionStalenessScanLimit: readOptionalPositiveInteger(
      env,
      "DATACORE_WORKER_SESSION_STALENESS_SCAN_LIMIT",
      50,
    ),
    workerSessionWatchdogEnabled: readOptionalBoolean(
      env,
      "DATACORE_WORKER_SESSION_WATCHDOG_ENABLED",
      false,
    ),
    workerSessionWatchdogMaxAttempts: readOptionalPositiveInteger(
      env,
      "DATACORE_WORKER_SESSION_WATCHDOG_MAX_ATTEMPTS",
      2,
    ),
    workerSessionWatchdogScanLimit: readOptionalPositiveInteger(
      env,
      "DATACORE_WORKER_SESSION_WATCHDOG_SCAN_LIMIT",
      50,
    ),
    coordinationEscalationWatchdogEnabled: readOptionalBoolean(
      env,
      "DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED",
      false,
    ),
    coordinationEscalationWatchdogMaxAttempts: readOptionalPositiveInteger(
      env,
      "DATACORE_COORDINATION_ESCALATION_WATCHDOG_MAX_ATTEMPTS",
      1,
    ),
    coordinationEscalationWatchdogScanLimit: readOptionalPositiveInteger(
      env,
      "DATACORE_COORDINATION_ESCALATION_WATCHDOG_SCAN_LIMIT",
      50,
    ),
    coordinationRecoveryWatchdogEnabled: readOptionalBoolean(
      env,
      "DATACORE_COORDINATION_RECOVERY_WATCHDOG_ENABLED",
      false,
    ),
    coordinationRecoveryWatchdogMaxAttempts: readOptionalPositiveInteger(
      env,
      "DATACORE_COORDINATION_RECOVERY_WATCHDOG_MAX_ATTEMPTS",
      3,
    ),
    coordinationRecoveryWatchdogScanLimit: readOptionalPositiveInteger(
      env,
      "DATACORE_COORDINATION_RECOVERY_WATCHDOG_SCAN_LIMIT",
      50,
    ),
    reviewAutoDispatcherEnabled: readOptionalBoolean(
      env,
      "DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED",
      false,
    ),
    reviewAutoDispatcherScanLimit: readOptionalPositiveInteger(
      env,
      "DATACORE_REVIEW_AUTO_DISPATCHER_SCAN_LIMIT",
      25,
    ),
    // Default 3 (DEFAULT_REWORK_ITERATION_LIMIT): unset used to mean no limit,
    // so a reviewer that kept requesting rework produced tasks forever.
    reworkIterationLimit: readOptionalPositiveInteger(
      env,
      "DATACORE_REWORK_ITERATION_LIMIT",
      DEFAULT_REWORK_ITERATION_LIMIT,
    ),
  };
}
