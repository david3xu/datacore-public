import { afterEach, describe, expect, test } from "bun:test";
import {
  attachResumeFailureWatchdog,
  type ExitObservableChild,
} from "../src/workers/session-lifecycle";
import type { BridgeConfig } from "../src/config/bridge";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { dispatch } = bridgeFixtures;

describe("attachResumeFailureWatchdog", () => {
  // Helper: a minimal fake child that lets a test trigger the "exit"
  // listener manually. Mirrors the ExitObservableChild interface from
  // bridge.ts and nothing else (no need to fake the full ChildProcess
  // surface).
  function fakeChild(): {
    readonly child: ExitObservableChild;
    trigger(code: number | null, signal: NodeJS.Signals | null): void;
  } {
    let listener: ((code: number | null, signal: NodeJS.Signals | null) => void) | undefined;
    return {
      child: {
        once(_event, l) {
          listener = l;
          return undefined;
        },
      },
      trigger(code, signal) {
        if (listener) listener(code, signal);
      },
    };
  }

  function makeConfigForWatchdog(): BridgeConfig {
    return {
      bind: "127.0.0.1",
      bridgeToken: "test-token",
      cliWorkerRoot: "/tmp",
      legacyDispatchScript: undefined,
      logDir: "/tmp",
      pidFile: "/tmp/host-worker-bridge.pid",
      port: 0,
      presenceHeartbeatIntervalSeconds: 10,
      presencePath: "/tmp/worker-presence.json",
      presenceStaleAfterSeconds: 120,
      presenceUpdater: "/bin/true",
      projectWorkspaces: {},
      runtimeLookupTimeoutSeconds: 0.1,
      runtimeToken: "tok",
      runtimeUrl: "http://127.0.0.1:1",
      sessionCloseHelper: "/bin/true",
      stateDir: "/tmp",
      workerRegistryPath: "/tmp/worker-registry.json",
    };
  }

  const handles = {
    externalSessionId: "thread-abc",
    openedAt: "2026-05-10T00:00:00.000Z",
    project: "Project-A",
    source: "codex-worker@gpt-6-luna",
    taskId: "DCP-AI13-test",
    tool: "codex",
  } as const;

  test("does nothing when session_dispatch_mode is not 'resumed'", async () => {
    const { child, trigger } = fakeChild();
    const writes: Array<{ reason: string }> = [];
    attachResumeFailureWatchdog(
      child,
      { session_dispatch_mode: "new_session" },
      handles,
      makeConfigForWatchdog(),
      { writer: async (_h, _c, reason) => { writes.push({ reason }); } },
    );
    // Even with a fast non-zero exit, the listener is not registered
    // for a new_session — but to be safe we trigger and verify zero
    // writes anyway.
    trigger(1, null);
    expect(writes).toHaveLength(0);
  });

  test("does nothing when session handles are undefined", async () => {
    const { child, trigger } = fakeChild();
    const writes: Array<{ reason: string }> = [];
    attachResumeFailureWatchdog(
      child,
      { session_dispatch_mode: "resumed" },
      undefined,
      makeConfigForWatchdog(),
      { writer: async (_h, _c, reason) => { writes.push({ reason }); } },
    );
    trigger(1, null);
    expect(writes).toHaveLength(0);
  });

  test("writes stale on resumed dispatch + early non-zero exit", async () => {
    const { child, trigger } = fakeChild();
    const writes: Array<{ handles: unknown; reason: string }> = [];
    let now = 1_000_000;
    attachResumeFailureWatchdog(
      child,
      { session_dispatch_mode: "resumed" },
      handles,
      makeConfigForWatchdog(),
      {
        nowMs: () => now,
        writer: async (h, _c, reason) => { writes.push({ handles: h, reason }); },
      },
    );
    // 800ms later, child exits with code 7
    now += 800;
    trigger(7, null);
    // Allow the void-prefixed async writer to settle.
    await Promise.resolve();
    expect(writes).toHaveLength(1);
    expect(writes[0].handles).toEqual(handles);
    expect(writes[0].reason).toContain("code=7");
    expect(writes[0].reason).toContain("within 800ms");
  });

  test("does NOT write stale on resumed dispatch + clean exit code 0", async () => {
    const { child, trigger } = fakeChild();
    const writes: Array<{ reason: string }> = [];
    let now = 1_000_000;
    attachResumeFailureWatchdog(
      child,
      { session_dispatch_mode: "resumed" },
      handles,
      makeConfigForWatchdog(),
      {
        nowMs: () => now,
        writer: async (_h, _c, reason) => { writes.push({ reason }); },
      },
    );
    now += 200;
    trigger(0, null);
    await Promise.resolve();
    expect(writes).toHaveLength(0);
  });

  test("does NOT write stale on resumed dispatch + late non-zero exit", async () => {
    const { child, trigger } = fakeChild();
    const writes: Array<{ reason: string }> = [];
    let now = 1_000_000;
    attachResumeFailureWatchdog(
      child,
      { session_dispatch_mode: "resumed" },
      handles,
      makeConfigForWatchdog(),
      {
        nowMs: () => now,
        writer: async (_h, _c, reason) => { writes.push({ reason }); },
        earlyExitWindowMs: 5000,
      },
    );
    // 30 seconds later — well past the 5s window
    now += 30_000;
    trigger(137, null);
    await Promise.resolve();
    expect(writes).toHaveLength(0);
  });
});
