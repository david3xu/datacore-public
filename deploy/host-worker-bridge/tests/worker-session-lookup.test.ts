import { afterEach, describe, expect, test } from "bun:test";
import {
  lookupActiveWorkerSession,
  type WorkerSession,
} from "../src/workers/session-lifecycle";
import type { BridgeConfig } from "../src/config/bridge";
import { resolveSessionScope } from "../src/workers/launch";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { dispatch, makeConfig, makeSession } = bridgeFixtures;

describe("resolveSessionScope", () => {
  test("returns the explicit scope when provided", () => {
    // Caller-supplied scope wins regardless of family default. This is
    // the escape hatch for an operator who wants per-task isolation
    // even on codex@*, or feature-wide reuse on copilot@* (rare but
    // expressible).
    expect(resolveSessionScope("codex-worker@gpt-6-luna", "task")).toBe("task");
    expect(resolveSessionScope("claude-review@opus", "feature")).toBe("feature");
  });

  test("defaults codex@* dispatches to feature scope", () => {
    // codex@* defaults to feature because long-running implementation
    // and edit loops benefit hugely from thread continuity across
    // phase-1A → phase-1B in the same feature.
    expect(resolveSessionScope("codex-worker@gpt-6-luna", undefined)).toBe("feature");
    expect(resolveSessionScope("codex-worker@gpt-6.1-sol", undefined)).toBe("feature");
    expect(resolveSessionScope("codex-worker@gpt-6-astra", undefined)).toBe("feature");
  });

  test("defaults review and non-Codex families to task scope", () => {
    // Review workers want a clean read of the diff, not the implementer's
    // session. Non-Codex families do not use the session-lookup path.
    expect(resolveSessionScope("claude-review@opus", undefined)).toBe("task");
    expect(resolveSessionScope("agy@gemini-3.8-flash-high", undefined)).toBe("task");
    expect(resolveSessionScope("pi@gpt-5.6-luna-mini", undefined)).toBe("task");
  });
});

describe("host worker bridge session lookup", () => {
  async function withRuntime(sessions: readonly WorkerSession[], assertion: (config: BridgeConfig, requests: URL[]) => Promise<void>): Promise<void> {
    const requests: URL[] = [];
    const server = Bun.serve({
      fetch(request) {
        const url = new URL(request.url);
        requests.push(url);
        expect(request.headers.get("authorization")).toBe("Bearer test-token");
        if (url.pathname !== "/api/v1/worker-sessions") {
          return Response.json({ error: "not_found" }, { status: 404 });
        }
        return Response.json({ sessions });
      },
      hostname: "127.0.0.1",
      port: 0,
    });

    try {
      await assertion(makeConfig({ runtimeToken: "test-token", runtimeUrl: `http://127.0.0.1:${server.port}` }), requests);
    } finally {
      server.stop(true);
    }
  }

  test("returns undefined without runtime config or for non-codex agents", async () => {
    await expect(lookupActiveWorkerSession("codex-worker@gpt-6-luna", "DCP-AI13-test", "Project-A", "task", makeConfig())).resolves.toBeUndefined();
    await expect(lookupActiveWorkerSession("claude-review@opus", "DCP-AI13-test", "Project-A", "task", makeConfig({ runtimeToken: "x", runtimeUrl: "http://127.0.0.1:9" }))).resolves.toBeUndefined();
    await expect(lookupActiveWorkerSession("agy@gemini-3.8-flash-high", "DCP-AI13-test", "Project-A", "task", makeConfig({ runtimeToken: "x", runtimeUrl: "http://127.0.0.1:9" }))).resolves.toBeUndefined();
  });

  test("filters to first active resumable matching codex session", async () => {
    await withRuntime([
      makeSession({ external_session_id: "wrong-tool", tool: "codex-aws" }),
      makeSession({ external_session_id: "closed", state: "closed" }),
      makeSession({ external_session_id: "wrong-task", task_id: "other-task" }),
      makeSession({ external_session_id: "real-session-uuid" }),
    ], async (config, requests) => {
      const result = await lookupActiveWorkerSession("codex-worker@gpt-6-luna", "DCP-AI13-test", "Project-A", "task", config);
      expect(result?.external_session_id).toBe("real-session-uuid");
      expect(requests).toHaveLength(1);
      // Query the runtime by tool family (codex), not by exact
      // owner_agent. The owner_agent param must not be sent — see the
      // cross-alias reuse test below for why this matters.
      expect(requests[0].searchParams.get("tool")).toBe("codex");
      expect(requests[0].searchParams.has("owner_agent")).toBe(false);
      // scope=task: task_id IS sent and used as a filter; "wrong-task"
      // session in the fixtures was correctly skipped.
      expect(requests[0].searchParams.get("task_id")).toBe("DCP-AI13-test");
      expect(requests[0].searchParams.get("project")).toBe("Project-A");
      expect(requests[0].searchParams.has("state")).toBe(false);
    });
  });

  test("finds session opened on a different model alias within the same codex tool family", async () => {
    // The session was opened earlier with `codex-worker@gpt-6-luna`. A
    // later lookup uses `codex-worker@gpt-6-astra` (e.g. a retry
    // after a rate-limit triggered an alias swap). Phase 1 of the
    // session-reuse work makes this case succeed — both aliases
    // share `tool="codex"`, so the lookup finds and reuses
    // the existing codex thread instead of starting a fresh one.
    await withRuntime([
      makeSession({
        external_session_id: "cross-alias-uuid",
        owner_agent: "codex-worker@gpt-6-luna",
      }),
    ], async (config, requests) => {
      const result = await lookupActiveWorkerSession(
        "codex-worker@gpt-6-astra",
        "DCP-AI13-test",
        "Project-A",
        "task",
        config,
      );
      expect(result?.external_session_id).toBe("cross-alias-uuid");
      expect(requests[0].searchParams.get("tool")).toBe("codex");
      expect(requests[0].searchParams.has("owner_agent")).toBe(false);
    });
  });

  test("scope=feature reuses an active session even when its task_id differs from the dispatch task_id", async () => {
    // Phase 2 of the session-reuse work: within-feature reuse. A
    // session was opened earlier on task "DCP-AI13-test"; a later
    // dispatch is for "DCP-AI13-different-task" in the same project
    // and tool family. With scope=feature, the lookup must find and
    // resume the existing codex thread rather than starting fresh.
    //
    // Mechanically: the lookup must NOT send task_id as a query
    // parameter, and the client-side task_id equality filter must
    // be bypassed.
    await withRuntime([
      makeSession({
        external_session_id: "feature-scope-uuid",
        task_id: "DCP-AI13-test",
      }),
    ], async (config, requests) => {
      const result = await lookupActiveWorkerSession(
        "codex-worker@gpt-6-luna",
        "DCP-AI13-different-task",
        "Project-A",
        "feature",
        config,
      );
      expect(result?.external_session_id).toBe("feature-scope-uuid");
      expect(requests[0].searchParams.has("task_id")).toBe(false);
      expect(requests[0].searchParams.get("tool")).toBe("codex");
      expect(requests[0].searchParams.get("project")).toBe("Project-A");
    });
  });

  test("scope=project also drops the task_id filter (same wire shape as feature in this architecture)", async () => {
    // scope=project is kept distinct from scope=feature in the type
    // for forward-compatibility with future setups where a project
    // spans multiple workspace roots. Today they have the same wire
    // shape because project == workspace.
    await withRuntime([
      makeSession({
        external_session_id: "project-scope-uuid",
        task_id: "some-earlier-task",
      }),
    ], async (config, requests) => {
      const result = await lookupActiveWorkerSession(
        "codex-worker@gpt-6-luna",
        "newer-task-id",
        "Project-A",
        "project",
        config,
      );
      expect(result?.external_session_id).toBe("project-scope-uuid");
      expect(requests[0].searchParams.has("task_id")).toBe(false);
    });
  });

  test("fails open on runtime errors", async () => {
    const server = Bun.serve({
      fetch() {
        return Response.json({ error: "boom" }, { status: 500 });
      },
      hostname: "127.0.0.1",
      port: 0,
    });
    try {
      const result = await lookupActiveWorkerSession("codex-worker@gpt-6-luna", "DCP-AI13-test", "Project-A", "task", makeConfig({ runtimeToken: "test-token", runtimeUrl: `http://127.0.0.1:${server.port}` }));
      expect(result).toBeUndefined();
    } finally {
      server.stop(true);
    }
  });
});
