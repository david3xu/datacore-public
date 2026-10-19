// Unit tests for T7 (0.1.57) — graceful shutdown helpers in
// host-worker-bridge. Two pure surfaces are unit-tested here:
//
//   1. parseDrainTimeoutMs: env-string → number | undefined, with
//      strict validation.
//   2. gracefulShutdown: pure async function with injectable sleep
//      and now() so the drain-window timeout can be deterministically
//      exercised without real wall-clock waits.
//
// The HTTP-layer integration (in-flight counter, /dispatch 503 during
// drain, fetch handler wiring) is exercised by the install-time live
// probe documented in RELEASES/0.1.57.md.

import { describe, expect, test } from "bun:test";

import { parseDrainTimeoutMs } from "../src/config/bridge";
import { gracefulShutdown } from "../src/server/graceful-shutdown";

describe("parseDrainTimeoutMs (T7 env contract)", () => {
  test("returns undefined when env is unset", () => {
    expect(parseDrainTimeoutMs(undefined)).toBeUndefined();
  });

  test("returns undefined when env is the empty string", () => {
    expect(parseDrainTimeoutMs("")).toBeUndefined();
  });

  test("returns undefined when env is whitespace only", () => {
    expect(parseDrainTimeoutMs("   ")).toBeUndefined();
  });

  test("returns 0 for explicit '0' (force-close immediately, pre-0.1.57 behavior)", () => {
    // Operator-explicit opt-out of the drain window. Distinct from
    // 'unset' because main() rejects unset but accepts 0.
    expect(parseDrainTimeoutMs("0")).toBe(0);
  });

  test("returns parsed number for positive integer strings", () => {
    expect(parseDrainTimeoutMs("60000")).toBe(60000);
    expect(parseDrainTimeoutMs("1")).toBe(1);
    expect(parseDrainTimeoutMs("300000")).toBe(300000);
  });

  test("throws on negative numbers", () => {
    expect(() => parseDrainTimeoutMs("-1")).toThrow(/non-negative integer/);
    expect(() => parseDrainTimeoutMs("-60000")).toThrow(/non-negative integer/);
  });

  test("throws on non-integer numbers (floats not accepted)", () => {
    // Drain timeout is in whole milliseconds; floats indicate
    // operator confusion about units (seconds vs ms).
    expect(() => parseDrainTimeoutMs("0.5")).toThrow(/non-negative integer/);
    expect(() => parseDrainTimeoutMs("60.5")).toThrow(/non-negative integer/);
  });

  test("throws on non-numeric input", () => {
    expect(() => parseDrainTimeoutMs("infinity")).toThrow(/non-negative integer/);
    expect(() => parseDrainTimeoutMs("abc")).toThrow(/non-negative integer/);
    expect(() => parseDrainTimeoutMs("60000ms")).toThrow(/non-negative integer/);
  });

  test("trims surrounding whitespace before parsing", () => {
    // Operator copy-paste shouldn't break the env parser.
    expect(parseDrainTimeoutMs("  60000  ")).toBe(60000);
  });
});

describe("gracefulShutdown (T7 drain helper with deterministic clock)", () => {
  /**
   * Builds a mock server with the same surface gracefulShutdown
   * expects from the real Bun.serve return: a `stop` function plus
   * the two T7-attached descriptors (__t7_inFlight, __t7_setAccepting).
   * Returns the mock and the spy state for assertions.
   */
  function mockServer(initialInFlight: number) {
    let inFlight = initialInFlight;
    let accepting = true;
    let stopCalls: Array<boolean | undefined> = [];
    return {
      server: {
        stop: (closeActive?: boolean): void => {
          stopCalls.push(closeActive);
        },
        get __t7_inFlight() {
          return inFlight;
        },
        __t7_setAccepting: (v: boolean): void => {
          accepting = v;
        },
      },
      drain: (target: number): void => {
        inFlight = target;
      },
      getAccepting: (): boolean => accepting,
      getStopCalls: (): ReadonlyArray<boolean | undefined> => stopCalls,
    };
  }

  test("drainTimeoutMs=0 short-circuits to immediate force-close (pre-0.1.57 behavior)", async () => {
    const { server, getStopCalls, getAccepting } = mockServer(3);
    const outcome = await gracefulShutdown({
      server,
      drainTimeoutMs: 0,
      sleep: async (): Promise<void> => {
        throw new Error("sleep MUST NOT be called when drainTimeoutMs=0");
      },
      now: () => 1000,
    });
    expect(outcome.drained).toBe(false);
    expect(outcome.inFlightAtClose).toBe(3);
    expect(outcome.elapsedMs).toBe(0);
    expect(getAccepting()).toBe(false); // Still flipped acceptingNew.
    expect(getStopCalls()).toEqual([true]); // Force-close with close-active=true.
  });

  test("drainTimeoutMs>0 with zero in-flight: clean immediate drain", async () => {
    const { server, getStopCalls } = mockServer(0);
    let sleepCalled = false;
    const outcome = await gracefulShutdown({
      server,
      drainTimeoutMs: 60000,
      sleep: async (): Promise<void> => {
        sleepCalled = true;
      },
      now: () => 5000,
    });
    expect(outcome.drained).toBe(true);
    expect(outcome.inFlightAtClose).toBe(0);
    expect(sleepCalled).toBe(false); // Never enters the poll loop.
    expect(getStopCalls()).toEqual([true]);
  });

  test("drains successfully when workers complete within the window", async () => {
    const { server, drain } = mockServer(2);
    let sleepCount = 0;
    let virtualNow = 0;
    // After 2 sleeps the in-flight counter hits zero (simulating
    // two workers completing during the drain window).
    const outcome = await gracefulShutdown({
      server,
      drainTimeoutMs: 1000,
      pollIntervalMs: 100,
      sleep: async (ms: number): Promise<void> => {
        sleepCount += 1;
        virtualNow += ms;
        if (sleepCount === 1) drain(1);
        if (sleepCount === 2) drain(0);
      },
      now: () => virtualNow,
    });
    expect(outcome.drained).toBe(true);
    expect(outcome.inFlightAtClose).toBe(0);
    expect(sleepCount).toBe(2);
    // 100ms per poll tick × 2 polls = 200ms virtual elapsed.
    expect(outcome.elapsedMs).toBe(200);
  });

  test("times out when in-flight never reaches zero (bounded drain window)", async () => {
    // T7 explicit goal: a stuck worker MUST NOT block the bridge
    // indefinitely. After drainTimeoutMs, force-close happens with
    // in-flight > 0 — losses are taken at the bounded window.
    const { server } = mockServer(2);
    let virtualNow = 0;
    const outcome = await gracefulShutdown({
      server,
      drainTimeoutMs: 500,
      pollIntervalMs: 100,
      sleep: async (ms: number): Promise<void> => {
        virtualNow += ms;
      },
      now: () => virtualNow,
    });
    expect(outcome.drained).toBe(false);
    expect(outcome.inFlightAtClose).toBe(2);
    expect(outcome.elapsedMs).toBeGreaterThanOrEqual(500);
  });

  test("flips acceptingNew=false BEFORE the drain loop starts", async () => {
    // Step 1 of the shutdown sequence is "stop accepting new
    // requests" — this MUST happen before any sleep so new dispatch
    // is rejected with 503 from the first poll tick onward.
    const { server, getAccepting } = mockServer(1);
    let acceptingAtFirstSleep: boolean | null = null;
    let virtualNow = 0;
    await gracefulShutdown({
      server,
      drainTimeoutMs: 200,
      pollIntervalMs: 100,
      sleep: async (ms: number): Promise<void> => {
        if (acceptingAtFirstSleep === null) {
          acceptingAtFirstSleep = getAccepting();
        }
        virtualNow += ms;
      },
      now: () => virtualNow,
    });
    // The callback assigns it; TypeScript cannot see that and narrows it to null.
    expect(acceptingAtFirstSleep as boolean | null).toBe(false);
    expect(getAccepting()).toBe(false);
  });

  test("calls server.stop(true) exactly once at the end", async () => {
    // Idempotency at the helper level: even if the drain succeeded
    // immediately, force-close happens once with closeActive=true
    // so the listener is fully released for the next bridge instance.
    const { server, getStopCalls } = mockServer(0);
    await gracefulShutdown({
      server,
      drainTimeoutMs: 1000,
      sleep: async (): Promise<void> => {},
      now: () => 0,
    });
    expect(getStopCalls()).toEqual([true]);
  });

  test("returns elapsedMs measured by the injected now() (no real wall-clock dependence)", async () => {
    // Tests must be deterministic; the helper accepts a now()
    // injection so virtual time can be advanced step-wise without
    // a real setTimeout delay.
    const { server } = mockServer(0);
    let calls = 0;
    const outcome = await gracefulShutdown({
      server,
      drainTimeoutMs: 1000,
      sleep: async (): Promise<void> => {},
      now: () => {
        // First call (start), second call (after loop) — advance 750ms.
        calls += 1;
        return calls === 1 ? 1_000_000 : 1_000_750;
      },
    });
    expect(outcome.elapsedMs).toBe(750);
  });
});
