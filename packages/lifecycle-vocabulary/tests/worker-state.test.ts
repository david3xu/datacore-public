import { describe, expect, test } from "bun:test";

import {
  TASK_WAKE_READINESS_STATE,
  TASK_WAKE_READINESS_STATES,
  WORKER_LIVENESS_STATE,
  WORKER_LIVENESS_STATES,
  isTaskWakeReadinessState,
  isWorkerLivenessState,
} from "@datacore/lifecycle-vocabulary";

describe("@datacore/lifecycle-vocabulary worker state", () => {
  test("exports canonical readiness and worker-liveness vocabularies", () => {
    expect(TASK_WAKE_READINESS_STATES).toEqual([
      "leased",
      "no_eligible_worker",
      "ready",
    ]);
    expect(TASK_WAKE_READINESS_STATE.noEligibleWorker).toBe("no_eligible_worker");
    expect(WORKER_LIVENESS_STATES).toEqual([
      "heartbeat_invalid",
      "heartbeat_live",
      "heartbeat_stale",
      "launcher_hint",
      "not_live",
    ]);
    expect(WORKER_LIVENESS_STATE.heartbeatInvalid).toBe("heartbeat_invalid");
  });

  test("guards accept only declared worker-state values", () => {
    expect(isTaskWakeReadinessState("ready")).toBe(true);
    expect(isTaskWakeReadinessState("sleeping")).toBe(false);
    expect(isWorkerLivenessState("heartbeat_invalid")).toBe(true);
    expect(isWorkerLivenessState("alive")).toBe(false);
  });

  test("worker-state vocabularies remain immutable", () => {
    expect(Object.isFrozen(TASK_WAKE_READINESS_STATES)).toBe(true);
    expect(Object.isFrozen(WORKER_LIVENESS_STATES)).toBe(true);
  });
});
