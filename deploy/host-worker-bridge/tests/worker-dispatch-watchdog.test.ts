import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { attachDispatchFailureWatchdog, readWorkerFinalMessage } from "../src/workers/dispatch-failure-watchdog";
import type { BridgeConfig } from "../src/config/bridge";
import { shouldMarkSessionStale, type ExitObservableChild } from "../src/workers/session-lifecycle";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { dispatch, makeTempDir, withTempEnv } = bridgeFixtures;

describe("shouldMarkSessionStale", () => {
  // The predicate is the heart of Phase 3b. It decides — from the
  // observed child exit code, signal, and elapsed time — whether the
  // bridge should write a worker_session(state="stale") event so the
  // Coordinator's watchdog requeues the task immediately rather than
  // waiting for the heartbeat-stale threshold (default 120s).

  test("returns false for new_session dispatches regardless of how the child exited", () => {
    // New-session dispatches that exit fast did not lose session
    // continuity (there was no session to lose). The existing wrapper
    // trap and coordinator paths handle them. The stale-write path
    // is only meaningful for resumed dispatches.
    expect(shouldMarkSessionStale("new_session", 1, null, 100, 5000)).toBe(false);
    expect(shouldMarkSessionStale("new_session", 0, null, 100, 5000)).toBe(false);
    expect(shouldMarkSessionStale("new_session", null, "SIGTERM", 100, 5000)).toBe(false);
    expect(shouldMarkSessionStale(undefined, 1, null, 100, 5000)).toBe(false);
  });

  test("returns false for resumed dispatches that exit after the window", () => {
    // A resumed child that runs past the window is doing real work,
    // not failing fast on a missing thread file. Late exits are
    // handled by the wrapper's trap (writes state="closed") and
    // optionally by the worker prompt itself.
    expect(shouldMarkSessionStale("resumed", 1, null, 5000, 5000)).toBe(false);
    expect(shouldMarkSessionStale("resumed", 1, null, 5001, 5000)).toBe(false);
    expect(shouldMarkSessionStale("resumed", 137, null, 60000, 5000)).toBe(false);
  });

  test("returns false for resumed dispatches that exit cleanly", () => {
    // A clean exit code 0 within the window is a legitimate short
    // task, not a resume failure. Don't mark stale.
    expect(shouldMarkSessionStale("resumed", 0, null, 100, 5000)).toBe(false);
    expect(shouldMarkSessionStale("resumed", 0, null, 4999, 5000)).toBe(false);
  });

  test("returns true for resumed dispatches that exit fast with non-zero code", () => {
    // The target case: codex resume rejected the thread file
    // (missing or corrupted) and the child exits within a few
    // seconds with a non-zero status.
    expect(shouldMarkSessionStale("resumed", 1, null, 100, 5000)).toBe(true);
    expect(shouldMarkSessionStale("resumed", 2, null, 1500, 5000)).toBe(true);
    expect(shouldMarkSessionStale("resumed", 127, null, 4999, 5000)).toBe(true);
  });

  test("returns true for resumed dispatches killed by signal within the window", () => {
    // A signal-killed child within the window is also a failure.
    // The signal could be from the bridge itself reaping a hung
    // resume, or an external kill. Either way the session is gone
    // and the Coordinator should requeue.
    expect(shouldMarkSessionStale("resumed", null, "SIGTERM", 100, 5000)).toBe(true);
    expect(shouldMarkSessionStale("resumed", null, "SIGKILL", 2000, 5000)).toBe(true);
  });

  test("returns true for ambiguous exits (null code, null signal) within the window", () => {
    // Node's child_process can emit exit with both code and signal
    // null in pathological cases (e.g., the parent's reference to
    // the child was severed). Treat ambiguity as failure within the
    // window — better to over-recover than to silently lose the
    // session.
    expect(shouldMarkSessionStale("resumed", null, null, 100, 5000)).toBe(true);
  });

  test("respects custom earlyExitWindowMs", () => {
    // The window is configurable for tests and for future tuning.
    // A 1-second window still catches a 500ms failure but rejects
    // a 1500ms one.
    expect(shouldMarkSessionStale("resumed", 1, null, 500, 1000)).toBe(true);
    expect(shouldMarkSessionStale("resumed", 1, null, 1500, 1000)).toBe(false);
  });
});

describe("attachDispatchFailureWatchdog", () => {
  function fakeChild(): {
    readonly child: ExitObservableChild;
    trigger(code: number | null, signal: NodeJS.Signals | null): void;
  } {
    let listener: ((code: number | null, signal: NodeJS.Signals | null) => void) | undefined;
    return {
      child: { once(_event, l) { listener = l; return undefined; } },
      trigger(code, signal) { if (listener) listener(code, signal); },
    };
  }

  function cfg(): BridgeConfig {
    return {
      bind: "127.0.0.1", bridgeToken: "t", cliWorkerRoot: "/tmp", legacyDispatchScript: undefined,
      logDir: "/tmp", pidFile: "/tmp/p.pid", port: 0, presenceHeartbeatIntervalSeconds: 10,
      presencePath: "/tmp/wp.json", presenceStaleAfterSeconds: 120, presenceUpdater: "/bin/true",
      projectWorkspaces: {}, runtimeLookupTimeoutSeconds: 0.1, runtimeToken: "tok",
      runtimeUrl: "http://127.0.0.1:1", sessionCloseHelper: "/bin/true", stateDir: "/tmp",
      workerRegistryPath: "/tmp/wr.json",
    } as unknown as BridgeConfig;
  }

  // attempt / executor_id / lease_id are REQUIRED by Runtime's coordination_failed
  // context schema and are forwarded from the intent by the poller. A fixture
  // without them would pass an argv-shape assertion and be rejected in production,
  // which is exactly what happened on 2026-08-26.
  const payload = {
    agent_id: "claude-review@opus",
    attempt: 1,
    executor_id: "claude-review-opus",
    lease_id: "lease-1",
    project: "datacore-platform",
    summary: "s",
    task_id: "T-1",
    task_type: "review",
  } as never;

  async function settle(): Promise<void> {
    await new Promise((r) => setTimeout(r, 5));
  }

  test("names the evidence a lost-outcome worker left behind, so the retry is not blind", async () => {
    // lifecycle-impl-p5wf4yg0-rework-2, 2026-08-28: the worker committed both
    // fixes, exited code=0 without calling update_task, and the task stayed in
    // "created". The lease expired, a second worker was dispatched, and nothing
    // in the failure record said the work was already done.
    const written: Record<string, unknown>[] = [];
    const { child, trigger } = fakeChild();
    const priorFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({
        count: 2,
        events: [
          { event_id: "e1", type: "code_node", content: "x", context: { task_id: "T-1" } },
          { event_id: "e2", type: "code_node", content: "y", context: { task_id: "T-1" } },
        ],
        project: "datacore-platform",
      }), { status: 200 })) as unknown as typeof fetch;
    try {
      withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
        attachDispatchFailureWatchdog(child, payload, cfg(), {
          appendOutcome: async (input) => { written.push(input as unknown as Record<string, unknown>); },
          readStatus: async () => "created",
          settleMs: 0,
        });
        trigger(0, null);
      });
      await new Promise((r) => setTimeout(r, 40));
    } finally {
      globalThis.fetch = priorFetch;
    }

    expect(written.length).toBe(1);
    const context = written[0].context as Record<string, unknown>;
    // Counted per type across code_node/code_edge/task_update, so assert the
    // signal is present and positive rather than an exact total.
    expect((context.metadata as Record<string, unknown>).worker_evidence_events as number).toBeGreaterThan(0);
    expect(String(context.failure_detail)).toContain("the work may already be done");
  });

  test("stays silent about evidence when none is readable, rather than claiming none exists", async () => {
    // listTaskScopedEvents is fail-soft and returns [] on transport failure, so
    // zero cannot distinguish "wrote nothing" from "could not read Runtime".
    // Reporting "left nothing behind" on zero would be an unverified claim.
    const written: Record<string, unknown>[] = [];
    const { child, trigger } = fakeChild();
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
      attachDispatchFailureWatchdog(child, payload, cfg(), {
        appendOutcome: async (input) => { written.push(input as unknown as Record<string, unknown>); },
        readStatus: async () => "created",
        settleMs: 0,
      });
      trigger(0, null);
    });
    await new Promise((r) => setTimeout(r, 40));

    expect(written.length).toBe(1);
    const context = written[0].context as Record<string, unknown>;
    expect(context.metadata).toBeUndefined();
    expect(String(context.failure_detail)).not.toContain("left nothing behind");
    expect(String(context.failure_detail)).not.toContain("may already be done");
  });

  test("surfaces the worker's final message so a considered refusal is not read as a crash", async () => {
    // 2026-09-22: a large-brief write exited code=0 with no outcome. The reason --
    // the worker's terminal message -- lived only in the run log. readWorkerFinalMessage
    // recovers it; the event must carry it in the detail and structured metadata so the
    // failure explains itself instead of reading as a silent crash.
    const written: Record<string, unknown>[] = [];
    const { child, trigger } = fakeChild();
    const reason =
      "Declined: hello.txt already holds the requested line; rewriting it would be an unverified change.";
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
      attachDispatchFailureWatchdog(child, payload, cfg(), {
        appendOutcome: async (input) => { written.push(input as unknown as Record<string, unknown>); },
        readStatus: async () => "created",
        logPath: "/tmp/run.log",
        readFinalMessage: () => reason,
        settleMs: 0,
      });
      trigger(0, null);
    });
    await new Promise((r) => setTimeout(r, 40));

    expect(written.length).toBe(1);
    const context = written[0].context as Record<string, unknown>;
    expect(String(context.failure_detail)).toContain(reason);
    expect(String(written[0].content)).toContain(reason);
    expect((context.metadata as Record<string, unknown>).worker_final_message).toBe(reason);
  });

  test("extracts plain-text CLI failures without forwarding OAuth URLs", () => {
    const logPath = join(makeTempDir(), "agy-run.log");
    writeFileSync(logPath, [
      "https://accounts.example.test/oauth?state=transient-state&code_challenge=transient-challenge",
      "Waiting for authentication (timeout 60s)...",
      "Error: authentication timed out.",
    ].join("\n"));

    expect(readWorkerFinalMessage(logPath)).toBe("Error: authentication timed out.");
  });

  test("records coordination_failed when the worker exits leaving the task re-dispatchable", async () => {
    // The loop this guards against: Coordinator derives failureCount purely from
    // coordination_failed events, so a worker that dies silently leaves the retry
    // budget untouched and its task is re-dispatched forever. Observed 2026-08-26
    // at ~1 dispatch/30s until the bridge was stopped by hand.
    const written: Record<string, unknown>[] = [];
    const { child, trigger } = fakeChild();
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
      attachDispatchFailureWatchdog(child, payload, cfg(), {
        appendOutcome: async (input) => { written.push(input as unknown as Record<string, unknown>); },
        readStatus: async () => "in_progress",
        settleMs: 0,
      });
      trigger(1, null);
    });
    await settle();

    expect(written.length).toBe(1);
    expect(written[0].type).toBe("coordination_failed");
    expect(written[0].project).toBe("datacore-platform");
    expect(written[0].source).toBe("host-worker-bridge");
    // Every field Runtime's coordination_failed schema requires. Asserting the
    // exact set is the point: the first version of this guard omitted attempt,
    // executor_id and lease_id, Runtime rejected every write, and because the
    // write helper reported status instead of throwing, the guard logged success
    // while recording nothing. The loop it existed to stop kept running.
    expect(Object.keys(written[0].context as object).sort()).toEqual([
      "attempt",
      "executor_id",
      "failure_class",
      "failure_detail",
      "lease_id",
      "target_agent",
      "work_id",
      "work_kind",
    ]);
  });

  test("waits for the pull dispatch outcome attempt before recording an exit", async () => {
    const written: Record<string, unknown>[] = [];
    const { child, trigger } = fakeChild();
    let markDispatchOutcomeRecorded!: () => void;
    const dispatchOutcomeRecorded = new Promise<void>((resolve) => {
      markDispatchOutcomeRecorded = resolve;
    });
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
      attachDispatchFailureWatchdog(child, payload, cfg(), {
        appendOutcome: async (input) => { written.push(input as unknown as Record<string, unknown>); },
        dispatchOutcomeRecorded,
        readStatus: async () => "created",
        settleMs: 0,
      });
      trigger(1, null);
    });
    await settle();
    expect(written).toHaveLength(0);

    markDispatchOutcomeRecorded();
    await settle();
    expect(written).toHaveLength(1);
    expect(written[0]?.type).toBe("coordination_failed");
  });

  test("writes nothing when the payload lacks the ids the outcome schema requires", async () => {
    // A rejected write is worse than no write: it reads as a recorded failure.
    const written: unknown[] = [];
    const { child, trigger } = fakeChild();
    const bare = { agent_id: "claude-review@opus", project: "datacore-platform", task_id: "T-1" } as never;
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
      attachDispatchFailureWatchdog(child, bare, cfg(), {
        appendOutcome: async (i) => { written.push(i); },
        readStatus: async () => "in_progress",
        settleMs: 0,
      });
      trigger(1, null);
    });
    await settle();
    expect(written.length).toBe(0);
  });

  test("stays silent when the worker completed its task", async () => {
    const written: unknown[] = [];
    const { child, trigger } = fakeChild();
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
      attachDispatchFailureWatchdog(child, payload, cfg(), {
        appendOutcome: async (i) => { written.push(i); },
        readStatus: async () => "completed",
        settleMs: 0,
      });
      trigger(0, null);
    });
    await settle();
    expect(written.length).toBe(0);
  });

  test("fires on a ZERO exit code when the task is still re-dispatchable", async () => {
    // Exit code is not the trigger, and must not be: the rate-limited CLI that
    // produced the real loop printed its message and exited 0 having done nothing.
    // Keying on a non-zero code would have missed exactly the case this exists for.
    const written: unknown[] = [];
    const { child, trigger } = fakeChild();
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
      attachDispatchFailureWatchdog(child, payload, cfg(), {
        appendOutcome: async (i) => { written.push(i); },
        readStatus: async () => "created",
        settleMs: 0,
      });
      trigger(0, null);
    });
    await settle();
    expect(written.length).toBe(1);
  });

  test("stays silent when the task status cannot be established", async () => {
    // Undefined means "do not conclude". A spurious failure burns the retry budget
    // of a task that may be running fine, which is worse than missing one.
    const written: unknown[] = [];
    const { child, trigger } = fakeChild();
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge" }, () => {
      attachDispatchFailureWatchdog(child, payload, cfg(), {
        appendOutcome: async (i) => { written.push(i); },
        readStatus: async () => undefined,
        settleMs: 0,
      });
      trigger(1, null);
    });
    await settle();
    expect(written.length).toBe(0);
  });

  test("stays silent without a source agent id, rather than writing a rejectable event", async () => {
    const written: unknown[] = [];
    const { child, trigger } = fakeChild();
    withTempEnv({ DATACORE_WORKER_BRIDGE_AGENT_ID: "" }, () => {
      attachDispatchFailureWatchdog(child, payload, cfg(), {
        appendOutcome: async (i) => { written.push(i); },
        readStatus: async () => "in_progress",
        settleMs: 0,
      });
      trigger(1, null);
    });
    await settle();
    expect(written.length).toBe(0);
  });
});
