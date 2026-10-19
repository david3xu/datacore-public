import { afterEach, describe, expect, test } from "bun:test";
import {
  createBridgeServer,
} from "../src/bridge";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { baseConfig } = bridgeFixtures;

// ───────────────────────────────────────────────────────────────────
// P1-6 (product-readiness 2026-06-09): bridge HTTP /metrics endpoint.
// Stand the server up with and without an orchestrator handle, then
// curl /metrics and assert the response shape.
// ───────────────────────────────────────────────────────────────────

function fakeOrchestratorMetricsSnapshot(
  overrides: Record<string, unknown> = {},
): {
  readonly running: boolean;
  readonly lastJsonlReadTs: string;
  readonly lastTriggerTs: string | null;
  readonly thresholdTokens: number;
  readonly sessionsTracked: number;
  readonly handoffsTriggered: number;
  readonly sessionTokens: Map<string, number>;
  readonly triggeredSessionIds: Set<string>;
} {
  return {
    running: true,
    lastJsonlReadTs: "2026-06-13T12:00:00.000Z",
    lastTriggerTs: null,
    thresholdTokens: 100,
    sessionsTracked: 0,
    handoffsTriggered: 0,
    sessionTokens: new Map(),
    triggeredSessionIds: new Set(),
    ...overrides,
  };
}

describe("createBridgeServer /metrics (P1-6 — Prometheus exposition)", () => {
  test("returns 503 + text body when orchestratorHandle is null (orchestrator opt-in-disabled)", async () => {
    // No second argument → orchestratorHandle defaults to null.
    const server = createBridgeServer(baseConfig());
    try {
      const res = await fetch(`${server.url}/metrics`);
      expect(res.status).toBe(503);
      expect(res.headers.get("content-type")).toContain("text/plain");
      const body = await res.text();
      expect(body).toContain("orchestrator not configured");
    } finally {
      server.stop(true);
    }
  });

  test("returns 200 + Prometheus text when orchestratorHandle is provided", async () => {
    // Build a minimal-but-realistic orchestrator handle. We don't
    // need to start the tail loop — only metricsSnapshot() is
    // exercised by /metrics.
    const fakeHandle = {
      stop: () => {},
      done: Promise.resolve(),
      metricsSnapshot: () =>
        fakeOrchestratorMetricsSnapshot({
          thresholdTokens: 750,
          sessionsTracked: 2,
          handoffsTriggered: 1,
          sessionTokens: new Map([
            ["ws-active-session", 320],
            ["ws-fired-session", 800],
          ]),
          triggeredSessionIds: new Set(["ws-fired-session"]),
        }),
    };
    const server = createBridgeServer(baseConfig(), fakeHandle);
    try {
      const res = await fetch(`${server.url}/metrics`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/plain");
      const body = await res.text();
      expect(body).toContain("datacore_orchestrator_handoffs_triggered_total 1");
      expect(body).toContain("datacore_orchestrator_sessions_tracked 2");
      expect(body).toContain("datacore_orchestrator_threshold_tokens 750");
      expect(body).toContain(
        'datacore_orchestrator_session_tokens{worker_session_id="ws-active-session",triggered="false"} 320',
      );
      expect(body).toContain(
        'datacore_orchestrator_session_tokens{worker_session_id="ws-fired-session",triggered="true"} 800',
      );
    } finally {
      server.stop(true);
    }
  });

  test("only GET is supported (POST /metrics → 404)", async () => {
    const fakeHandle = {
      stop: () => {},
      done: Promise.resolve(),
      metricsSnapshot: () => fakeOrchestratorMetricsSnapshot({ thresholdTokens: 100 }),
    };
    const server = createBridgeServer(baseConfig(), fakeHandle);
    try {
      const res = await fetch(`${server.url}/metrics`, { method: "POST" });
      expect(res.status).toBe(404);
    } finally {
      server.stop(true);
    }
  });

  test("/health still works alongside /metrics", async () => {
    const fakeHandle = {
      stop: () => {},
      done: Promise.resolve(),
      metricsSnapshot: () =>
        fakeOrchestratorMetricsSnapshot({
          sessionsTracked: 2,
          lastTriggerTs: "2026-06-13T12:01:00.000Z",
        }),
    };
    const server = createBridgeServer(baseConfig(), fakeHandle);
    try {
      const res = await fetch(`${server.url}/health`);
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        service: string;
        orchestrator: {
          running: boolean;
          sessions_tracked: number;
          last_jsonl_read_ts: string;
        } | null;
      };
      expect(json.service).toBe("host-worker-bridge");
      expect(json.orchestrator?.running).toBe(true);
      expect(json.orchestrator?.sessions_tracked).toBe(2);
      expect(json.orchestrator?.last_jsonl_read_ts).toBe("2026-06-13T12:00:00.000Z");
    } finally {
      server.stop(true);
    }
  });
});
