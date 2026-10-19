import { afterEach, describe, expect, test } from "bun:test";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts";
import { writeWorkerSessionStale } from "../src/workers/session-lifecycle";
import type { BridgeConfig } from "../src/config/bridge";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { makeConfig } = bridgeFixtures;

describe("writeWorkerSessionStale", () => {
  // Integration-style test: stand up a real Bun.serve mock runtime,
  // call the writer, verify the request shape. This is the same
  // approach used by the existing session-lookup tests.
  function makeConfig(overrides: Partial<BridgeConfig> = {}): BridgeConfig {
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
      runtimeToken: "test-token",
      runtimeUrl: undefined,
      sessionCloseHelper: "/bin/true",
      stateDir: "/tmp",
      workerRegistryPath: "/tmp/worker-registry.json",
      ...overrides,
    };
  }

  const handles = {
    externalSessionId: "thread-xyz",
    openedAt: "2026-05-10T00:00:00.000Z",
    project: "Project-Stale",
    source: "codex-worker@gpt-6-luna",
    taskId: "DCP-AI13-stale",
    tool: "codex",
  } as const;

  test("is a no-op when runtime config is missing", async () => {
    // Without a runtime URL the writer cannot POST anything; verify
    // it fails silently rather than throwing.
    await writeWorkerSessionStale(handles, makeConfig({ runtimeUrl: undefined, runtimeToken: undefined }), "no runtime");
    // No exception: pass.
    expect(true).toBe(true);
  });

  test("POSTs a worker_session(state='stale') event to the Runtime events endpoint with the expected shape", async () => {
    const requests: Array<{ url: URL; body: unknown; forwardedAgent: string | null }> = [];
    const server = Bun.serve({
      async fetch(request) {
        const url = new URL(request.url);
        const body = await request.json();
        requests.push({ url, body, forwardedAgent: request.headers.get("x-datacore-forwarded-agent") });
        expect(request.headers.get("authorization")).toBe("Bearer test-token");
        expect(request.headers.get("content-type")).toBe("application/json");
        return Response.json({ event_id: "fake-event-id" }, { status: 201 });
      },
      hostname: "127.0.0.1",
      port: 0,
    });
    try {
      await writeWorkerSessionStale(
        handles,
        makeConfig({ runtimeUrl: `http://127.0.0.1:${server.port}` }),
        "child exited code=7 within 800ms of resume",
      );
      expect(requests).toHaveLength(1);
      // Canonical path constant from runtime-contracts — the bridge no
      // longer owns Runtime endpoint knowledge (deployTopology guard);
      // it delegates to @datacore/worker-runtime, which builds the
      // path from this same constant.
      expect(requests[0].url.pathname).toBe(RUNTIME_EVENTS_PATH);
      const body = requests[0].body as {
        content: string;
        context: Record<string, unknown>;
        project: string;
        source: string;
        type: string;
      };
      expect(body.type).toBe("worker_session");
      expect(requests[0].forwardedAgent).toBe("codex-worker@gpt-6-luna");
      expect(body.project).toBe("Project-Stale");
      expect(body.source).toBe("codex-worker@gpt-6-luna");
      expect(body.context.state).toBe("stale");
      expect(body.context.external_session_id).toBe("thread-xyz");
      expect(body.context.task_id).toBe("DCP-AI13-stale");
      expect(body.context.tool).toBe("codex");
      expect(body.context.stale_reason).toContain("code=7");
      // Stale events MUST NOT carry closed_at — see the writer
      // docstring and the worker-runtime helper for the architectural
      // reason (Coordinator distinguishes "worker said it was done"
      // from "bridge observed it die" by closed_at presence).
      expect(body.context.closed_at).toBeUndefined();
    } finally {
      server.stop(true);
    }
  });

  test("swallows network errors silently (fire-and-forget)", async () => {
    // A runtime outage during the stale-write path must not crash
    // the bridge. Point the writer at a port that nothing is
    // listening on and verify no exception escapes.
    await writeWorkerSessionStale(
      handles,
      makeConfig({ runtimeUrl: "http://127.0.0.1:1" }),
      "runtime down test",
    );
    expect(true).toBe(true);
  });
});
