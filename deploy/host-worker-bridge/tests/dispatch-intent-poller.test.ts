import { describe, expect, test } from "bun:test";

import { loadDispatchIntentPollerConfig } from "../src/dispatch-intent-poller/config";
import { pollOnceForDispatchIntent } from "../src/dispatch-intent-poller/poll";
import { readAgentSessionId } from "../src/dispatch-intent-poller/session";
import type {
  DispatchIntentPollerConfig,
  DispatchIntentPollerDeps,
} from "../src/dispatch-intent-poller/types";

// Oracles anchored here so a contract change breaks one declaration.
const RUNTIME_URL = "https://runtime.invalid";
const RUNTIME_TOKEN = "test-token";
const BRIDGE_AGENT_ID = "host-worker-bridge-test";
const PROJECT = "test-project";
const INTENT_ID = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
const EVENT_ID = "11111111-2222-3333-4444-555555555555";
const AGENT_ID = "worker@impl";
const TASK_ID = "task-1";
const SUMMARY = "Do the thing.";
const TASK_COMPLEXITY = "routine";
const LEASE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const DEFAULT_INTERVAL_MS = 15_000;
const CUSTOM_INTERVAL_MS = 5_000;
const HTTP_OK = 200;
const HTTP_CONFLICT = 409;
const STEP_LIST = "list";
const STEP_CLAIM = "claim";
const STEP_TASK_STATE = "task_state";
const STEP_RECORD = "record_attempt";
const STEP_LAUNCH = "launch";
const STEP_OUTCOME = "outcome";

function enabledConfig(
  overrides: Partial<DispatchIntentPollerConfig> = {},
): DispatchIntentPollerConfig {
  return {
    enabled: true,
    intervalMs: DEFAULT_INTERVAL_MS,
    project: PROJECT,
    runtimeToken: RUNTIME_TOKEN,
    runtimeUrl: RUNTIME_URL,
    sourceAgentId: BRIDGE_AGENT_ID,
    ...overrides,
  };
}

function intentRow(
  contextOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    content: `Requested dispatch of ${TASK_ID}.`,
    context: {
      attempt: 1,
      executor_id: "cli-executor",
      intent_id: INTENT_ID,
      lease_id: LEASE_ID,
      summary: SUMMARY,
      target_agent: AGENT_ID,
      work_id: TASK_ID,
      work_kind: "task",
      ...contextOverrides,
    },
    event_id: EVENT_ID,
    project: PROJECT,
    source: "coordinator-test",
    timestamp: "2026-08-08T00:00:00.000Z",
  };
}

interface Harness {
  readonly calls: string[];
  readonly connections: Array<{ runtimeToken: string; runtimeUrl: string }>;
  readonly deps: DispatchIntentPollerDeps;
  readonly launched: Array<Record<string, unknown>>;
  readonly outcomes: Array<{ project: string; type: string }>;
  readonly contexts: Array<Record<string, unknown>>;
}

function createHarness(options: {
  readonly claimStatus?: number;
  readonly config?: DispatchIntentPollerConfig;
  readonly failAttemptRecord?: boolean;
  readonly failList?: boolean;
  readonly failOutcomeWrite?: boolean;
  readonly launchThrows?: boolean;
  readonly launchReport?: { log_path?: string; reasoning_effort?: string; worker_session_id?: string };
  readonly agentSessionId?: string;
  readonly onLaunch?: (dispatchOutcomeRecorded: Promise<void>) => void;
  readonly onOutcome?: (type: string) => void;
  readonly taskState?: {
    readonly leaseId?: string;
    readonly project: string;
    readonly status: string;
    readonly taskId: string;
  } | null;
  readonly rows?: unknown[];
} = {}): Harness {
  const calls: string[] = [];
  const connections: Array<{ runtimeToken: string; runtimeUrl: string }> = [];
  const launched: Array<Record<string, unknown>> = [];
  const outcomes: Array<{ project: string; type: string }> = [];
  const contexts: Array<Record<string, unknown>> = [];

  const deps: DispatchIntentPollerDeps = {
    appendOutcomeEvent: async (input) => {
      calls.push(STEP_OUTCOME);
      if (options.failOutcomeWrite) {
        throw new Error("append failed");
      }
      outcomes.push({ project: input.project, type: input.type });
      contexts.push(input.context);
      options.onOutcome?.(input.type);
    },
    claim: async (input) => {
      calls.push(STEP_CLAIM);
      connections.push({
        runtimeToken: input.runtimeToken,
        runtimeUrl: input.runtimeUrl,
      });
      return { body: {}, status: options.claimStatus ?? HTTP_OK };
    },
    config: options.config ?? enabledConfig(),
    launch: (payload, dispatchOutcomeRecorded) => {
      calls.push(STEP_LAUNCH);
      options.onLaunch?.(dispatchOutcomeRecorded);
      if (options.launchThrows) {
        throw new Error("spawn refused");
      }
      launched.push(payload);
      return options.launchReport;
    },
    readAgentSessionId: async () => options.agentSessionId,
    readTaskDispatchState: async (project, taskId, connection) => {
      calls.push(STEP_TASK_STATE);
      connections.push({
        runtimeToken: connection.runtimeToken ?? "",
        runtimeUrl: connection.runtimeUrl ?? "",
      });
      return options.taskState === null
        ? undefined
        : options.taskState ?? { leaseId: LEASE_ID, project, status: "assigned", taskId };
    },
    list: async (input) => {
      calls.push(STEP_LIST);
      connections.push({
        runtimeToken: input.runtimeToken,
        runtimeUrl: input.runtimeUrl,
      });
      if (options.failList) {
        throw new Error("list failed");
      }
      return {
        body: { count: 0, intents: options.rows ?? [intentRow()] },
        status: HTTP_OK,
      };
    },
    recordAttempt: async (input) => {
      calls.push(STEP_RECORD);
      connections.push({
        runtimeToken: input.runtimeToken,
        runtimeUrl: input.runtimeUrl,
      });
      if (options.failAttemptRecord) {
        throw new Error("record failed");
      }
      return { body: {}, status: HTTP_OK };
    },
  };

  return { calls, connections, contexts, deps, launched, outcomes };
}

describe("loadDispatchIntentPollerConfig", () => {
  test("stays disabled unless explicitly opted in", () => {
    const config = loadDispatchIntentPollerConfig({
      DATACORE_RUNTIME_BEARER_TOKEN: RUNTIME_TOKEN,
      DATACORE_RUNTIME_URL: RUNTIME_URL,
      DATACORE_WORKER_BRIDGE_AGENT_ID: BRIDGE_AGENT_ID,
    });

    expect(config.enabled).toBe(false);
  });

  test("stays disabled when opted in but credentials are missing", () => {
    expect(
      loadDispatchIntentPollerConfig({
        DATACORE_RUNTIME_URL: RUNTIME_URL,
        DATACORE_WORKER_BRIDGE_AGENT_ID: BRIDGE_AGENT_ID,
        DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
      }).enabled,
    ).toBe(false);

    expect(
      loadDispatchIntentPollerConfig({
        DATACORE_RUNTIME_BEARER_TOKEN: RUNTIME_TOKEN,
        DATACORE_WORKER_BRIDGE_AGENT_ID: BRIDGE_AGENT_ID,
        DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
      }).enabled,
    ).toBe(false);
  });

  test("stays disabled without a source agent id, even with both credentials", () => {
    const config = loadDispatchIntentPollerConfig({
      DATACORE_RUNTIME_BEARER_TOKEN: RUNTIME_TOKEN,
      DATACORE_RUNTIME_URL: RUNTIME_URL,
      DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
    });

    // Outcome events are authored as this identity and Runtime rejects a source
    // mismatch. Refusing to start beats polling and then failing every outcome
    // write after a worker has already been spawned.
    expect(config.enabled).toBe(false);
    expect(config.sourceAgentId).toBe("");
  });

  test("treats a whitespace-only source agent id as absent", () => {
    expect(
      loadDispatchIntentPollerConfig({
        DATACORE_RUNTIME_BEARER_TOKEN: RUNTIME_TOKEN,
        DATACORE_RUNTIME_URL: RUNTIME_URL,
        DATACORE_WORKER_BRIDGE_AGENT_ID: "   ",
        DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
      }).enabled,
    ).toBe(false);
  });

  test("enables with the opt-in plus both credentials plus a source identity", () => {
    const config = loadDispatchIntentPollerConfig({
      DATACORE_RUNTIME_BEARER_TOKEN: RUNTIME_TOKEN,
      DATACORE_RUNTIME_URL: `${RUNTIME_URL}/`,
      DATACORE_WORKER_BRIDGE_AGENT_ID: BRIDGE_AGENT_ID,
      DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
      DATACORE_WORKER_BRIDGE_POLL_INTERVAL_MS: String(CUSTOM_INTERVAL_MS),
      DATACORE_WORKER_BRIDGE_POLL_PROJECT: PROJECT,
    });

    expect(config.enabled).toBe(true);
    expect(config.intervalMs).toBe(CUSTOM_INTERVAL_MS);
    expect(config.project).toBe(PROJECT);
    expect(config.runtimeUrl).toBe(RUNTIME_URL);
    expect(config.sourceAgentId).toBe(BRIDGE_AGENT_ID);
  });

  test("falls back to the default interval when the override is invalid or too small", () => {
    for (const raw of ["not-a-number", "0", "-1", "10"]) {
      expect(
        loadDispatchIntentPollerConfig({
          DATACORE_WORKER_BRIDGE_POLL_INTERVAL_MS: raw,
        }).intervalMs,
      ).toBe(DEFAULT_INTERVAL_MS);
    }
  });
});

describe("pollOnceForDispatchIntent", () => {
  test("does nothing when disabled", async () => {
    const harness = createHarness({
      config: enabledConfig({ enabled: false }),
    });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      kind: "disabled",
    });
    expect(harness.calls).toEqual([]);
  });

  test("reports idle without claiming when the queue is empty", async () => {
    const harness = createHarness({ rows: [] });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      kind: "idle",
    });
    expect(harness.calls).toEqual([STEP_LIST]);
  });

  test("records the spawn attempt before launching, never after", async () => {
    const harness = createHarness();

    const outcome = await pollOnceForDispatchIntent(harness.deps);

    expect(outcome).toEqual({ kind: "spawned", intentId: INTENT_ID });
    // The ordering is the fail-closed guarantee: losing the attempt record is the
    // only path by which a future re-claim could double-spawn a worker.
    expect(harness.calls).toEqual([
      STEP_LIST,
      STEP_CLAIM,
      STEP_TASK_STATE,
      STEP_RECORD,
      STEP_LAUNCH,
      STEP_OUTCOME,
    ]);
  });

  test("threads one Runtime connection through every call", async () => {
    const harness = createHarness();

    await pollOnceForDispatchIntent(harness.deps);

    for (const connection of harness.connections) {
      expect(connection).toEqual({
        runtimeToken: RUNTIME_TOKEN,
        runtimeUrl: RUNTIME_URL,
      });
    }
    expect(harness.connections).toHaveLength(4);
  });

  test("passes the payload the bridge dispatch path expects", async () => {
    const harness = createHarness({
      rows: [intentRow({ task_complexity: TASK_COMPLEXITY })],
    });

    await pollOnceForDispatchIntent(harness.deps);

    expect(harness.launched[0]).toEqual({
      agent_id: AGENT_ID,
      attempt: 1,
      executor_id: "cli-executor",
      lease_id: LEASE_ID,
      project: PROJECT,
      summary: SUMMARY,
      task_complexity: TASK_COMPLEXITY,
      task_id: TASK_ID,
    });
  });

  test("omits task_complexity rather than sending undefined", async () => {
    const harness = createHarness();

    await pollOnceForDispatchIntent(harness.deps);

    expect("task_complexity" in (harness.launched[0] ?? {})).toBe(false);
    expect("workspace" in (harness.launched[0] ?? {})).toBe(false);
  });

  test("forwards explicit workspace from the dispatch intent when present", async () => {
    const harness = createHarness({
      rows: [intentRow({ workspace: "/Users/example/Developer/personal-decision-os-dataset" })],
    });

    await pollOnceForDispatchIntent(harness.deps);

    expect(harness.launched[0]?.workspace).toBe("/Users/example/Developer/personal-decision-os-dataset");
  });

  test("records the launched CLI reasoning effort on the dispatch event", async () => {
    const harness = createHarness({
      launchReport: { reasoning_effort: "high" },
    });

    await pollOnceForDispatchIntent(harness.deps);

    expect(harness.contexts.at(-1)?.reasoning_effort).toBe("high");
  });

  test("skips without spawning when another holder already claimed the intent", async () => {
    const harness = createHarness({ claimStatus: HTTP_CONFLICT });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      kind: "claim_conflict",
      intentId: INTENT_ID,
    });
    expect(harness.calls).toEqual([STEP_LIST, STEP_CLAIM]);
    expect(harness.launched).toEqual([]);
  });

  test("claims but does not spawn an intent after its task has failed", async () => {
    const harness = createHarness({
      taskState: { project: PROJECT, status: "failed", taskId: TASK_ID },
    });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      intentId: INTENT_ID,
      kind: "stale_intent",
      reason: "task status failed is outside the runnable lane",
    });
    expect(harness.calls).toEqual([STEP_LIST, STEP_CLAIM, STEP_TASK_STATE]);
    expect(harness.launched).toEqual([]);
  });

  test("does not spawn an intent if its lease is no longer current", async () => {
    const harness = createHarness({
      taskState: {
        leaseId: "replacement-lease",
        project: PROJECT,
        status: "assigned",
        taskId: TASK_ID,
      },
    });

    expect((await pollOnceForDispatchIntent(harness.deps)).kind).toBe("stale_intent");
    expect(harness.calls).toEqual([STEP_LIST, STEP_CLAIM, STEP_TASK_STATE]);
    expect(harness.launched).toEqual([]);
  });

  test("fails closed when Runtime task state cannot be read", async () => {
    const harness = createHarness({ taskState: null });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      kind: "task_state_unavailable",
      intentId: INTENT_ID,
    });
    expect(harness.launched).toEqual([]);
  });

  test("refuses to spawn when the attempt record fails", async () => {
    const harness = createHarness({ failAttemptRecord: true });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      kind: "transport_error",
    });
    expect(harness.launched).toEqual([]);
  });

  test("does not claim an intent it cannot act on", async () => {
    for (const missing of ["intent_id", "target_agent", "work_id", "summary"]) {
      const context = intentRow().context as Record<string, unknown>;
      delete context[missing];
      const harness = createHarness({
        rows: [{ ...intentRow(), context }],
      });

      const outcome = await pollOnceForDispatchIntent(harness.deps);

      // Claims are permanent, so claiming an unusable intent would wedge it.
      expect(outcome.kind).toBe("malformed");
      expect(harness.calls).toEqual([STEP_LIST]);
    }
  });

  test("authors coordination_failed when the spawn throws", async () => {
    const harness = createHarness({ launchThrows: true });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      kind: "spawn_failed",
      intentId: INTENT_ID,
    });
    expect(harness.outcomes).toEqual([
      { project: PROJECT, type: "coordination_failed" },
    ]);
  });

  test("reuses the existing coordination vocabulary rather than a new outcome type", async () => {
    const harness = createHarness();

    await pollOnceForDispatchIntent(harness.deps);

    expect(harness.outcomes).toEqual([
      { project: PROJECT, type: "coordination_dispatched" },
    ]);
  });

  test("a failed outcome write does not re-spawn or throw", async () => {
    const harness = createHarness({ failOutcomeWrite: true });

    // The worker is already running. Re-spawning to fix bookkeeping would be the
    // double spawn this design exists to prevent.
    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      kind: "spawned",
      intentId: INTENT_ID,
    });
    expect(harness.launched).toHaveLength(1);
  });

  test("a list failure is reported without claiming or spawning", async () => {
    const harness = createHarness({ failList: true });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      kind: "transport_error",
    });
    expect(harness.launched).toEqual([]);
  });
});

describe("a bridge that declares its served agents only claims their intents", () => {
  const OWN_AGENT = "codex-worker@gpt-6-luna";
  const FOREIGN_AGENT = "codex-review@gpt-6-sol";
  const OWN_INTENT_ID = "9b2f6c1e-0000-4000-8000-000000000001";

  test("parses DATACORE_WORKER_BRIDGE_SERVED_AGENTS and leaves it unset by default", () => {
    const base = {
      DATACORE_RUNTIME_BEARER_TOKEN: RUNTIME_TOKEN,
      DATACORE_RUNTIME_URL: RUNTIME_URL,
      DATACORE_WORKER_BRIDGE_AGENT_ID: BRIDGE_AGENT_ID,
      DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
    };
    expect(loadDispatchIntentPollerConfig(base).servedAgents).toBeUndefined();
    expect(
      loadDispatchIntentPollerConfig({
        ...base,
        DATACORE_WORKER_BRIDGE_SERVED_AGENTS: ` ${OWN_AGENT} , ,other@m `,
      }).servedAgents,
    ).toEqual([OWN_AGENT, "other@m"]);
  });

  test("skips an intent addressed to another bridge's worker and claims its own", async () => {
    // 2026-09-23 on dcp2: three bridges polled one project and each claimed the
    // oldest intent regardless of target, so the terra review bridge spawned the
    // luna implementation worker under its review credential.
    const harness = createHarness({
      config: enabledConfig({ servedAgents: [OWN_AGENT] }),
      rows: [
        intentRow({ target_agent: FOREIGN_AGENT }),
        intentRow({ intent_id: OWN_INTENT_ID, target_agent: OWN_AGENT }),
      ],
    });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({
      intentId: OWN_INTENT_ID,
      kind: "spawned",
    });
    expect(harness.launched).toHaveLength(1);
    expect(harness.launched[0]?.agent_id).toBe(OWN_AGENT);
  });

  test("stays idle without claiming when every queued intent belongs to another bridge", async () => {
    const harness = createHarness({
      config: enabledConfig({ servedAgents: [OWN_AGENT] }),
      rows: [intentRow({ target_agent: FOREIGN_AGENT })],
    });

    expect(await pollOnceForDispatchIntent(harness.deps)).toEqual({ kind: "idle" });
    expect(harness.calls).toEqual([STEP_LIST]);
  });

  test("a bridge that declares nothing still claims the first intent, as before", async () => {
    const harness = createHarness({
      rows: [intentRow({ target_agent: FOREIGN_AGENT })],
    });

    expect((await pollOnceForDispatchIntent(harness.deps)).kind).toBe("spawned");
    expect(harness.launched[0]?.agent_id).toBe(FOREIGN_AGENT);
  });
});

describe("the dispatch record names the agent's own session", () => {
  // Claude Code and Codex each keep a full session history of their own, far
  // richer than the bridge's stdout capture. The only key into it is the id the
  // CLI mints at startup. Without it on the workflow event, the handoff trail can
  // say a task was dispatched and to whom and still not say WHICH session did the
  // work -- the agent's transcript is then reachable only through a run log the
  // handoff record does not otherwise depend on.
  test("carries agent_session_id, the run log path and the bridge session id", async () => {
    const harness = createHarness({
      launchReport: { log_path: "/runs/claude-worker_sonnet-20260829-abc.log", worker_session_id: "ws-1" },
      agentSessionId: "79a5b60e-8e4d-44eb-ba8c-ba3192d8c8d0",
    });
    await pollOnceForDispatchIntent(harness.deps);
    expect(harness.contexts).toHaveLength(1);
    expect(harness.contexts[0]?.agent_session_id).toBe("79a5b60e-8e4d-44eb-ba8c-ba3192d8c8d0");
    expect(harness.contexts[0]?.worker_run_log).toBe("/runs/claude-worker_sonnet-20260829-abc.log");
    expect(harness.contexts[0]?.worker_session_id).toBe("ws-1");
  });

  test("releases the failure watchdog only after recording the dispatch outcome", async () => {
    const order: string[] = [];
    const harness = createHarness({
      launchReport: { log_path: "/runs/x.log" },
      agentSessionId: "session-1",
      onLaunch: (dispatchOutcomeRecorded) => {
        void dispatchOutcomeRecorded.then(() => order.push("worker failure"));
      },
      onOutcome: (type) => order.push(type),
    });

    await pollOnceForDispatchIntent(harness.deps);
    await Promise.resolve();

    expect(order).toEqual(["coordination_dispatched", "worker failure"]);
  });

  test("still dispatches when the id never appears, rather than blocking on a worker", async () => {
    // Best-effort by design: a worker that is slow to announce itself, or a family
    // that announces differently, must degrade the record and not the dispatch.
    const harness = createHarness({ launchReport: { log_path: "/runs/x.log" } });
    const outcome = await pollOnceForDispatchIntent(harness.deps);
    expect(outcome).toEqual({ kind: "spawned", intentId: INTENT_ID });
    expect(harness.outcomes).toEqual([{ project: PROJECT, type: "coordination_dispatched" }]);
    expect("agent_session_id" in (harness.contexts[0] ?? {})).toBe(false);
  });

  test("omits the fields entirely when launch reports nothing", async () => {
    const harness = createHarness();
    await pollOnceForDispatchIntent(harness.deps);
    expect("agent_session_id" in (harness.contexts[0] ?? {})).toBe(false);
    expect("worker_run_log" in (harness.contexts[0] ?? {})).toBe(false);
  });
});

describe("readAgentSessionId", () => {
  test("reads the id from the CLI's init record", async () => {
    const body = [
      JSON.stringify({ type: "worker_run_metadata", schema_version: 1, project: "p", task_id: "T" }),
      JSON.stringify({ type: "system", subtype: "init", session_id: "sess-abc", cwd: "/w" }),
      JSON.stringify({ type: "assistant" }),
    ].join("\n");
    expect(await readAgentSessionId("/x.log", { readFile: async () => body })).toBe("sess-abc");
  });

  test("refuses a session_id that is not in a system record", async () => {
    // Worker output must not be able to nominate the session the record points at.
    const body = [
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({ type: "assistant", session_id: "impersonated" }),
    ].join("\n");
    expect(await readAgentSessionId("/x.log", { readFile: async () => body, timeoutMs: 0 })).toBeUndefined();
  });

  test("gives up at the deadline instead of holding the poller open", async () => {
    const started = Date.now();
    expect(await readAgentSessionId("/missing.log", {
      readFile: async () => { throw new Error("ENOENT"); },
      timeoutMs: 60,
      intervalMs: 10,
    })).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
