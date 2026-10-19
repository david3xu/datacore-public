import { isOneOf } from "./string-membership.ts";

export const TASK_WAKE_READINESS_STATE = {
  leased: "leased",
  noEligibleWorker: "no_eligible_worker",
  ready: "ready",
} as const;

export const TASK_WAKE_READINESS_STATES = Object.freeze(
  Object.values(TASK_WAKE_READINESS_STATE),
);

export type TaskWakeReadinessState =
  (typeof TASK_WAKE_READINESS_STATES)[number];

export function isTaskWakeReadinessState(
  value: string,
): value is TaskWakeReadinessState {
  return isOneOf(value, TASK_WAKE_READINESS_STATES);
}

export const WORKER_LIVENESS_STATE = {
  heartbeatInvalid: "heartbeat_invalid",
  heartbeatLive: "heartbeat_live",
  heartbeatStale: "heartbeat_stale",
  launcherHint: "launcher_hint",
  notLive: "not_live",
} as const;

export const WORKER_LIVENESS_STATES = Object.freeze(
  Object.values(WORKER_LIVENESS_STATE),
);

export type WorkerLivenessState = (typeof WORKER_LIVENESS_STATES)[number];

export function isWorkerLivenessState(
  value: string,
): value is WorkerLivenessState {
  return isOneOf(value, WORKER_LIVENESS_STATES);
}

/**
 * Dispatch failure classes.
 *
 * These strings are load-bearing rather than cosmetic. A blocked task carries its
 * failure class as `escalation_reason`, and `CoordinationRecoveryWatchdog` will
 * only requeue a task when an operator's `expected_failure_class` matches it
 * exactly. That exact-match rule is a safeguard: it stops a recovery signal aimed
 * at one root cause from unblocking a task that is actually blocked by another.
 *
 * Declared here rather than as literals at the producing sites so that the string
 * an operator must supply is discoverable, and so the two dispatch transports
 * cannot drift into near-miss spellings of the same condition.
 *
 * The two bridge classes are deliberately distinct rather than merged, because
 * they are different root causes needing different operator action:
 *
 * - `hostWorkerBridgeDispatchFailed` is the push transport failing to reach the
 *   bridge at all. The operator checks that the bridge is running and reachable.
 * - `hostWorkerBridgeSpawnFailed` is the bridge itself failing to start the
 *   worker process after claiming the work (ADR 0027 pull transport). The bridge
 *   is reachable; the spawn is the problem.
 *
 * Merging them would let a "bridge is back up" recovery signal unblock a task
 * whose spawn is still broken, which is exactly what the exact-match rule exists
 * to prevent.
 */
export const DISPATCH_FAILURE_CLASS = {
  hostWorkerBridgeDispatchFailed: "host_worker_bridge_dispatch_failed",
  hostWorkerBridgeSpawnFailed: "host_worker_bridge_spawn_failed",
} as const;

export const DISPATCH_FAILURE_CLASSES = Object.freeze(
  Object.values(DISPATCH_FAILURE_CLASS),
);

type DispatchFailureClass = (typeof DISPATCH_FAILURE_CLASSES)[number];

export function isDispatchFailureClass(
  value: string,
): value is DispatchFailureClass {
  return isOneOf(value, DISPATCH_FAILURE_CLASSES);
}
