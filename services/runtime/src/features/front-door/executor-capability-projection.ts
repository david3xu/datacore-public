import { readFile, stat } from "node:fs/promises";

import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { formatIsoTimestampSeconds } from "@datacore/workspace-tooling/time";
import {
  DEFAULT_PROJECTION_MAX_AGE_SECONDS,
  DEFAULT_PROJECTION_PATH,
  PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_UNKNOWN,
  PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH,
  PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
  PREFLIGHT_UNKNOWN_REASON_MALFORMED,
  PREFLIGHT_UNKNOWN_REASON_MISSING,
  PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED,
  PREFLIGHT_UNKNOWN_REASON_STALE,
  PREFLIGHT_UNKNOWN_REASON_TABLE_EMPTY,
  PREFLIGHT_UNKNOWN_REASON_TABLE_UNAVAILABLE,
  PREFLIGHT_UNKNOWN_REASON_UNREADABLE,
  PREFLIGHT_UNKNOWN_REMEDIATION_PROJECTION_UNAVAILABLE,
  PROJECTION_CONTRACT_V1,
  PROJECTION_MAX_AGE_ENV,
  PROJECTION_PATH_ENV,
  type ExecutorCapabilityProjection,
  type ExecutorCapabilityTuple,
  type PreflightStatus,
} from "@datacore/runtime-contracts/executor-capability-projection";
import type {
  StorageAdapter,
  StoredExecutorCapabilityProjection,
} from "../../adapters/storage/contract.js";
import { log } from "../../platform/logging/index.js";
import {
  validateProjectionShape,
} from "./executor-capability-projection-shape.js";

const MILLISECONDS_PER_SECOND = 1000;

/**
 * Runtime-side reader for the executor-capability projection that
 * Coordinator publishes. Two transports during migration: the
 * Runtime-owned table introduced by ADR 0026, preferred, and the original
 * ADR 0021 filesystem path, retained as fallback.
 *
 * Three-state read result: ok | blocked | unknown. `unknown` is the
 * only honest answer when the projection is absent, malformed, or
 * stale beyond the freshness threshold; the reader never invents
 * certainty under unavailability.
 *
 * The projection schema lives at
 * `services/coordinator/contracts/executor-capability-projection.json`.
 * Shared preflight vocabulary is package-backed so Runtime, Coordinator,
 * and operator tooling do not drift independently.
 */

export {
  DEFAULT_PROJECTION_MAX_AGE_SECONDS,
  DEFAULT_PROJECTION_PATH,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_UNKNOWN,
  PROJECTION_CONTRACT_V1,
  PROJECTION_MAX_AGE_ENV,
  PROJECTION_PATH_ENV,
};
export type { ExecutorCapabilityProjection };
// Coordinator writes the projection once at startup; there is no
// in-flight reload path today (see ADR 0021 implementation notes,
// "No reload mechanism"). So a steady-state Coordinator that has been
// running for hours produces a projection whose `generated_at` is
// hours old — that is healthy, not stale. Staleness here means
// "Coordinator died long ago and was never restarted, but the file
// it left behind still exists." 24 hours is conservative for that
// case while never firing on a healthy long-lived Coordinator.

// PreflightStatus is module-internal in commit 1; commit 3 (CLI/dashboard)
// will widen its visibility if needed. The DispatchPreflightResult.status
// property carries the literal union as its type, so external callers
// can switch on the values via the exported PREFLIGHT_STATUS_* constants
// without needing the type union itself.

interface PreflightTaskIdentity {
  readonly project: string;
  readonly phase?: string;
  readonly assignedTo?: string;
  readonly taskType?: string;
}

export interface DispatchPreflightResult {
  readonly status: PreflightStatus;
  readonly reason?: string;
  readonly remediation?: string;
  readonly remediation_details?: DispatchPreflightRemediation;
  readonly checked_at: string;
  readonly projection_version?: string;
}

interface DispatchPreflightRemediation {
  readonly remediation_kind: "executor_capability_projection_stale" | "executor_capability_projection_unavailable";
  readonly action_required: string;
  readonly allowed_shape: Record<string, unknown>;
  readonly example: Record<string, unknown>;
}

export interface ProjectionReaderConfig {
  readonly path: string | undefined;
  readonly maxAgeSeconds: number;
}

interface ProjectionReadOk {
  readonly kind: "ok";
  readonly projection: ExecutorCapabilityProjection;
  readonly generatedAt: Date;
}

interface ProjectionReadUnknown {
  readonly kind: "unknown";
  readonly reason: string;
  readonly generatedAt?: Date;
}

type ProjectionReadResult = ProjectionReadOk | ProjectionReadUnknown;

/**
 * Read and validate the projection at the configured path. Returns a
 * tagged union so the caller cannot accidentally use a stale or invalid
 * projection. All I/O is async; all failures are surfaced as `unknown`
 * with a stable reason string.
 *
 * `now` is injected for testability.
 */
export async function readExecutorCapabilityProjection(
  config: ProjectionReaderConfig,
  now: () => Date = () => new Date(),
): Promise<ProjectionReadResult> {
  if (!config.path) {
    return { kind: "unknown", reason: PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED };
  }

  let raw: string;
  try {
    await stat(config.path);
  } catch {
    return { kind: "unknown", reason: PREFLIGHT_UNKNOWN_REASON_MISSING };
  }
  try {
    raw = await readFile(config.path, "utf8");
  } catch {
    return { kind: "unknown", reason: PREFLIGHT_UNKNOWN_REASON_UNREADABLE };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "unknown", reason: PREFLIGHT_UNKNOWN_REASON_MALFORMED };
  }

  const validation = validateProjectionShape(parsed);
  if (validation.kind === "invalid") {
    return { kind: "unknown", reason: validation.reason };
  }

  const projection = validation.projection;
  const generatedAt = new Date(projection.generated_at);
  if (Number.isNaN(generatedAt.getTime())) {
    return { kind: "unknown", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }

  const ageSeconds = Math.floor((now().getTime() - generatedAt.getTime()) / 1000);
  if (ageSeconds > config.maxAgeSeconds) {
    return { generatedAt, kind: "unknown", reason: PREFLIGHT_UNKNOWN_REASON_STALE };
  }

  return { kind: "ok", projection, generatedAt };
}

/**
 * Table-first read (ADR 0026). Prefers the Runtime-owned projection row and
 * falls back to the configured file path so the transports can run side by side
 * during migration.
 *
 * Staleness is judged on the payload's `generated_at`, the same basis the file
 * reader uses, rather than on the row's `stored_at`. `generated_at` is when the
 * capability set was actually true; `stored_at` only records when Runtime
 * received it, so a Coordinator republishing an old projection would look fresh
 * under `stored_at` and correctly look stale under `generated_at`.
 *
 * `now` is injected for testability.
 */
export async function readExecutorCapabilityProjectionPreferringStore(
  store: Pick<StorageAdapter, "getExecutorCapabilityProjection">,
  config: ProjectionReaderConfig,
  now: () => Date = () => new Date(),
): Promise<ProjectionReadResult> {
  let stored: StoredExecutorCapabilityProjection | null;
  try {
    stored = await store.getExecutorCapabilityProjection();
  } catch (error) {
    log.warn("executor_capability_projection_store_unreadable", {
      message: errorMessage(error),
    });
    return {
      kind: "unknown",
      reason: PREFLIGHT_UNKNOWN_REASON_TABLE_UNAVAILABLE,
    };
  }

  if (!stored) {
    const fromFile = await readExecutorCapabilityProjection(config, now);
    if (fromFile.kind === "ok") {
      return fromFile;
    }
    // No row and no usable file. Report the table reason, since the table is the
    // authoritative transport and the file is only a migration fallback.
    return { kind: "unknown", reason: PREFLIGHT_UNKNOWN_REASON_TABLE_EMPTY };
  }

  const validation = validateProjectionShape(stored.projection);
  if (validation.kind === "invalid") {
    return { kind: "unknown", reason: validation.reason };
  }

  const projection = validation.projection;
  const generatedAt = new Date(projection.generated_at);
  if (Number.isNaN(generatedAt.getTime())) {
    return { kind: "unknown", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }

  const ageSeconds = Math.floor(
    (now().getTime() - generatedAt.getTime()) / MILLISECONDS_PER_SECOND,
  );
  if (ageSeconds > config.maxAgeSeconds) {
    return {
      generatedAt,
      kind: "unknown",
      reason: PREFLIGHT_UNKNOWN_REASON_STALE,
    };
  }

  return { generatedAt, kind: "ok", projection };
}

/**
 * Pure function: given a parsed projection and a task identity, decide
 * preflight status. Mirrors Coordinator's matcher semantics from
 * `services/coordinator/src/router/service.ts` for the dimensions
 * project / phase / task_type / target_agent.
 */
export function evaluatePreflightAgainstProjection(
  projection: ExecutorCapabilityProjection,
  task: PreflightTaskIdentity,
): { matched: boolean } {
  for (const capability of projection.capabilities) {
    if (task.assignedTo && capability.target_agent !== task.assignedTo) {
      continue;
    }
    if (capability.projects !== null && !capability.projects.includes(task.project)) {
      continue;
    }
    if (
      task.phase !== undefined
      && capability.phases !== null
      && !capability.phases.includes(task.phase)
    ) {
      continue;
    }
    if (
      capability.task_types !== null
      && (task.taskType === undefined || !capability.task_types.includes(task.taskType))
    ) {
      continue;
    }
    return { matched: true };
  }
  return { matched: false };
}

/**
 * High-level preflight: reads the projection, evaluates against the task,
 * and returns a `DispatchPreflightResult` ready to attach to a
 * `wake_worker` response. Never throws; failures are mapped to
 * `status: "unknown"`.
 *
 * When `store` is supplied, the Runtime-owned table is preferred and the
 * configured file path is used only as fallback (ADR 0026). Omitting `store`
 * keeps the original ADR 0021 file-only behaviour, which is what the pure
 * reader tests exercise.
 */
export async function preflightWakeWorker(
  task: PreflightTaskIdentity,
  config: ProjectionReaderConfig,
  now: () => Date = () => new Date(),
  store?: Pick<StorageAdapter, "getExecutorCapabilityProjection">,
): Promise<DispatchPreflightResult> {
  const checked_at = formatIsoTimestampSeconds(now());
  const read = store
    ? await readExecutorCapabilityProjectionPreferringStore(store, config, now)
    : await readExecutorCapabilityProjection(config, now);

  if (read.kind === "unknown") {
    const projectionVersion = read.generatedAt
      ? formatIsoTimestampSeconds(read.generatedAt)
      : undefined;
    if (read.reason === PREFLIGHT_UNKNOWN_REASON_STALE) {
      return {
        checked_at,
        ...(projectionVersion ? { projection_version: projectionVersion } : {}),
        reason: read.reason,
        remediation: PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION,
        remediation_details: staleProjectionRemediation(config, projectionVersion),
        status: PREFLIGHT_STATUS_BLOCKED,
      };
    }

    return {
      checked_at,
      reason: read.reason,
      remediation: PREFLIGHT_UNKNOWN_REMEDIATION_PROJECTION_UNAVAILABLE,
      remediation_details: unavailableProjectionRemediation(config),
      status: PREFLIGHT_STATUS_UNKNOWN,
    };
  }

  const projectionVersion = formatIsoTimestampSeconds(read.generatedAt);
  if (read.projection.contract !== PROJECTION_CONTRACT_V1) {
    return {
      checked_at,
      projection_version: projectionVersion,
      reason: PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH,
      status: PREFLIGHT_STATUS_UNKNOWN,
    };
  }

  const evaluation = evaluatePreflightAgainstProjection(read.projection, task);
  if (evaluation.matched) {
    return {
      checked_at,
      projection_version: projectionVersion,
      status: PREFLIGHT_STATUS_OK,
    };
  }

  return {
    checked_at,
    projection_version: projectionVersion,
    reason: PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
    remediation: PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
    status: PREFLIGHT_STATUS_BLOCKED,
  };
}

function staleProjectionRemediation(
  config: ProjectionReaderConfig,
  projectionVersion: string | undefined,
): DispatchPreflightRemediation {
  return {
    action_required: PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION,
    allowed_shape: {
      coordinator: {
        action: "restart_or_republish_projection",
        env: {
          [PROJECTION_MAX_AGE_ENV]: "positive integer seconds",
          [PROJECTION_PATH_ENV]: "shared projection file path readable by Runtime",
        },
      },
      retry: {
        tool: "wake_worker",
        condition: "projection_version is newer than the stale version",
      },
    },
    example: {
      projection_path: config.path ?? DEFAULT_PROJECTION_PATH,
      stale_projection_version: projectionVersion ?? null,
      verify_with: "wake_worker.dispatch_preflight.projection_version",
    },
    remediation_kind: "executor_capability_projection_stale",
  };
}

function unavailableProjectionRemediation(
  config: ProjectionReaderConfig,
): DispatchPreflightRemediation {
  return {
    action_required: PREFLIGHT_UNKNOWN_REMEDIATION_PROJECTION_UNAVAILABLE,
    allowed_shape: {
      coordinator: {
        action: "publish_executor_capability_projection",
        env: {
          [PROJECTION_PATH_ENV]: "shared projection file path readable by Runtime",
        },
      },
      retry: {
        tool: "wake_worker",
        condition: "Runtime can read a fresh executor-capability projection",
      },
    },
    example: {
      projection_path: config.path ?? DEFAULT_PROJECTION_PATH,
      verify_with: "wake_worker.dispatch_preflight.status",
    },
    remediation_kind: "executor_capability_projection_unavailable",
  };
}

/**
 * Resolve reader configuration from environment variables, mirroring the
 * Coordinator-side defaults. Used by the front-door wiring; tests inject
 * config directly.
 */
export function resolveProjectionReaderConfig(
  env: NodeJS.ProcessEnv,
): ProjectionReaderConfig {
  const rawPath = env[PROJECTION_PATH_ENV]?.trim();
  const path = rawPath && rawPath.length > 0 ? rawPath : DEFAULT_PROJECTION_PATH;

  const rawMaxAge = env[PROJECTION_MAX_AGE_ENV]?.trim();
  let maxAgeSeconds = DEFAULT_PROJECTION_MAX_AGE_SECONDS;
  if (rawMaxAge && rawMaxAge.length > 0) {
    const parsed = Number.parseInt(rawMaxAge, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      maxAgeSeconds = parsed;
    } else {
      log.warn("executor_capability_projection_max_age_invalid", {
        fallback_seconds: DEFAULT_PROJECTION_MAX_AGE_SECONDS,
        raw_value: rawMaxAge,
      });
    }
  }

  return { maxAgeSeconds, path };
}
