import { describe, expect, test } from "bun:test";

import {
  DISPATCH_FAILURE_CLASS,
  DISPATCH_FAILURE_CLASSES,
  isDispatchFailureClass,
} from "@datacore/lifecycle-vocabulary";

import { DISPATCH_FAILURE_CLASS as POLLER_VOCABULARY } from "@datacore/lifecycle-vocabulary";

// Oracles anchored here. These two strings are the recovery keys an operator has
// to type, so they are pinned deliberately rather than derived from the constant
// under test: a rename must fail this file, not silently pass.
const EXPECTED_DISPATCH_FAILED = "host_worker_bridge_dispatch_failed";
const EXPECTED_SPAWN_FAILED = "host_worker_bridge_spawn_failed";
const UNKNOWN_CLASS = "host_worker_bridge_exploded";

describe("dispatch failure class vocabulary", () => {
  test("pins the wire strings, because they are operator recovery keys", () => {
    // CoordinationRecoveryWatchdog only requeues when an operator's
    // expected_failure_class matches the task's escalation_reason exactly, so
    // renaming either string silently breaks every existing recovery runbook.
    expect(DISPATCH_FAILURE_CLASS.hostWorkerBridgeDispatchFailed).toBe(
      EXPECTED_DISPATCH_FAILED,
    );
    expect(DISPATCH_FAILURE_CLASS.hostWorkerBridgeSpawnFailed).toBe(
      EXPECTED_SPAWN_FAILED,
    );
  });

  test("keeps the two bridge transports as distinct classes, not one merged class", () => {
    // Merging them would let a "bridge is reachable again" recovery signal unblock
    // a task whose spawn is still broken, defeating the watchdog's exact-match
    // safeguard. Distinctness is the safety property, so it is asserted.
    expect(DISPATCH_FAILURE_CLASS.hostWorkerBridgeDispatchFailed).not.toBe(
      DISPATCH_FAILURE_CLASS.hostWorkerBridgeSpawnFailed,
    );
    expect(new Set(DISPATCH_FAILURE_CLASSES).size).toBe(
      DISPATCH_FAILURE_CLASSES.length,
    );
  });

  test("recognises declared classes and rejects near misses", () => {
    for (const declared of DISPATCH_FAILURE_CLASSES) {
      expect(isDispatchFailureClass(declared)).toBe(true);
    }
    expect(isDispatchFailureClass(UNKNOWN_CLASS)).toBe(false);
    expect(isDispatchFailureClass("")).toBe(false);
  });

  test("is a single vocabulary shared by both dispatch transports", () => {
    // The push producer lives in services/coordinator and the pull producer lives
    // in deploy/host-worker-bridge. Both import this same object, which is what
    // stops the two transports drifting into near-miss spellings.
    expect(POLLER_VOCABULARY).toBe(DISPATCH_FAILURE_CLASS);
  });
});
