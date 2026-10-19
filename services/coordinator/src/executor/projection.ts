import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { prettyJson } from "@datacore/workspace-tooling/json";
import { formatIsoTimestampSeconds } from "@datacore/workspace-tooling/time";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import {
  DEFAULT_PROJECTION_PATH,
  PROJECTION_CONTRACT_V1,
  type ExecutorCapabilityProjection,
  type ExecutorCapabilityProjectionSource,
  type ExecutorCapabilityTuple,
} from "@datacore/runtime-contracts/executor-capability-projection";
import { log } from "../platform/logging/index.js";
import type { ExecutorProfile } from "./contract.js";

/**
 * Coordinator publishes an executor-capability projection at startup so
 * Runtime can preflight wake_worker requests against it. See ADR 0021.
 *
 * The projection is filesystem-published under
 * $DATACORE_HOME/coordinator/executor-capability-projection.json by
 * default. Both Coordinator and Runtime read DATACORE_EXECUTOR_CAPABILITY_PROJECTION_PATH
 * for path overrides; defaults differ per service when env is unset.
 *
 * The contract version is encoded in the `contract` field. Shape-breaking
 * changes require bumping the version; field additions do not.
 */

export { DEFAULT_PROJECTION_PATH, PROJECTION_CONTRACT_V1 };
export type {
  ExecutorCapabilityProjection,
  ExecutorCapabilityProjectionSource,
  ExecutorCapabilityTuple,
};
export const PROJECTION_FILE_MODE = 0o600;
const PROJECTION_TMP_SUFFIX = ".tmp";

/**
 * Build a projection from the loaded executor profiles. Pure function:
 * no I/O, no logging, no environment reads. Output is deterministic —
 * capabilities are sorted by profile_id, allowlists are sorted alphabetically,
 * and the timestamp is taken from the injected clock.
 */
export function buildExecutorCapabilityProjection(
  profiles: readonly ExecutorProfile[],
  source: ExecutorCapabilityProjectionSource,
  now: () => Date = () => new Date(),
): ExecutorCapabilityProjection {
  const capabilities: ExecutorCapabilityTuple[] = [];
  for (const profile of profiles) {
    if (profile.mode !== "cli") continue;
    capabilities.push({
      profile_id: profile.executorId,
      target_agent: profile.targetAgent,
      projects: normalizeAllowlist(profile.projects),
      phases: normalizeAllowlist(profile.phases),
      task_types: normalizeAllowlist(profile.taskTypes),
      mcp_tool_bundles: normalizeAllowlist(profile.mcpToolBundles),
    });
  }
  capabilities.sort((a, b) => a.profile_id.localeCompare(b.profile_id));

  return {
    capabilities,
    contract: PROJECTION_CONTRACT_V1,
    generated_at: formatIsoTimestampSeconds(now()),
    source,
  };
}

/**
 * Atomically write the projection to disk. Creates parent directories
 * as needed. Mode 0600 matches the worker-presence.json precedent —
 * the projection is owned by the Coordinator process and not intended
 * for unprivileged readers.
 */
export function writeExecutorCapabilityProjection(
  path: string,
  projection: ExecutorCapabilityProjection,
): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmpPath = `${path}${PROJECTION_TMP_SUFFIX}`;
  writeFileSync(tmpPath, `${prettyJson(projection)}\n`, "utf8");
  chmodSync(tmpPath, PROJECTION_FILE_MODE);
  renameSync(tmpPath, path);
}

/**
 * Convenience wrapper: build and write in one call, with structured
 * logging. Failure to write is logged but not thrown — the projection
 * is observability metadata, not a critical-path artifact, and a
 * dispatching Coordinator without a fresh projection is preferable to
 * a Coordinator that refuses to start. Runtime will surface the missing
 * projection as `dispatch_preflight.status: "unknown"`.
 */
export function publishExecutorCapabilityProjection(
  path: string,
  profiles: readonly ExecutorProfile[],
  source: ExecutorCapabilityProjectionSource,
  now: () => Date = () => new Date(),
): ExecutorCapabilityProjection | undefined {
  const projection = buildExecutorCapabilityProjection(profiles, source, now);
  try {
    writeExecutorCapabilityProjection(path, projection);
    log.info("executor_capability_projection_published", {
      capability_count: projection.capabilities.length,
      generated_at: projection.generated_at,
      path,
    });
    return projection;
  } catch (error) {
    log.warn("executor_capability_projection_publish_failed", {
      error: errorMessageOrFallback(error, "unknown publish failure"),
      path,
    });
    return undefined;
  }
}

/**
 * Minimal structural contract for the Runtime publish call. Declared here rather
 * than importing the concrete client so this module stays testable with a stub
 * and does not couple projection building to a transport.
 */
export interface ExecutorCapabilityProjectionPublisher {
  publishExecutorCapabilityProjection(input: {
    readonly projection: unknown;
  }): Promise<{
    readonly capabilityCount: number;
    readonly coordinatorAgentId: string;
    readonly projectionVersion: number;
    readonly storedAt: string;
  }>;
}

/**
 * Publish the projection to Runtime's table transport (ADR 0026) in addition to
 * the file write above. Both transports stay live during migration.
 *
 * Failure is logged and swallowed, for the same reason the file write is: a
 * Coordinator that refuses to start because Runtime was briefly unreachable is
 * worse than one dispatching against a slightly stale projection, and Runtime
 * degrades to `dispatch_preflight.status: "unknown"` with a table-specific
 * reason rather than inventing certainty.
 *
 * The log events are deliberately distinct from the file-write events. A silent
 * API-publish failure while the file write succeeds would otherwise be masked by
 * the reader's file fallback, so retiring the file transport is gated on these
 * events showing the API publish to be reliable in practice, not merely landed.
 */
export async function publishExecutorCapabilityProjectionToRuntime(
  publisher: ExecutorCapabilityProjectionPublisher,
  projection: ExecutorCapabilityProjection,
): Promise<void> {
  try {
    const stored = await publisher.publishExecutorCapabilityProjection({
      projection,
    });
    log.info("executor_capability_projection_api_published", {
      capability_count: stored.capabilityCount,
      coordinator_agent_id: stored.coordinatorAgentId,
      projection_version: stored.projectionVersion,
      stored_at: stored.storedAt,
    });
  } catch (error) {
    log.warn("executor_capability_projection_api_publish_failed", {
      error: errorMessageOrFallback(error, "unknown api publish failure"),
      generated_at: projection.generated_at,
    });
  }
}

function normalizeAllowlist(
  values: readonly string[] | undefined,
): readonly string[] | null {
  if (!values || values.length === 0) {
    return null;
  }
  return [...values].sort((a, b) => a.localeCompare(b));
}
