import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_WATCH_INTERVAL_SECONDS,
  EXIT_HAS_UNRESOLVABLE_BLOCKER,
  EXIT_OK,
  FRONT_DOOR_RESOLVABLE_BLOCKER_CATEGORIES,
  LIFECYCLE_BLOCKER_CATEGORIES_ALL,
  LIFECYCLE_BLOCKER_CATEGORY_ACTIVE_REWORK,
  LIFECYCLE_BLOCKER_CATEGORY_MISSING_LESSON_CAPTURE,
  LIFECYCLE_BLOCKER_CATEGORY_MISSING_REQUIRED_EVIDENCE,
  LIFECYCLE_BLOCKER_CATEGORY_MISSING_REVIEW_VERDICT,
  LIFECYCLE_BLOCKER_CATEGORY_NO_ELIGIBLE_WORKER,
  LIFECYCLE_BLOCKER_CATEGORY_TASK_BLOCKED,
  LIVENESS_STATE_HEARTBEAT_INVALID,
  LIVENESS_STATE_HEARTBEAT_LIVE,
  LIVENESS_STATE_HEARTBEAT_STALE,
  LIVENESS_STATE_LAUNCHER_HINT,
  LIVENESS_STATE_NOT_LIVE,
  LIVENESS_STATES_ALL,
  MAX_WATCH_INTERVAL_SECONDS,
  MIN_WATCH_INTERVAL_SECONDS,
  type BriefingTask,
  type BriefingWorker,
  type CliOptions,
  type ContainerInfo,
  type ExecutorProfile,
  type PresenceEntry,
  type ResolvedConfig,
  type StatusReport,
} from "./status/contracts";
import {
  HelpRequested,
  helpText,
  parseOptions,
  resolveConfig,
} from "./status/options";
import {
  countCandidateProfiles,
  extractLifecycleReadinessForTask,
  findEscalationReasonForTask,
  isValidLifecycleBlockerCategory,
  parseLifecycleBlocker,
  profileMatchesTask,
  buildTaskSection,
} from "./status/tasks";
import {
  buildWorkerSection,
  isLiveByHeartbeat,
  isValidLivenessState,
} from "./status/workers";
import {
  bridgeStaleSkewSeconds,
  buildBridgeSection,
  buildLedgerSection,
  parsePsLine,
  redactCommandLineSecrets,
} from "./status/bridge";
import { computeExitCode } from "./status/report";
import { readPresenceFile } from "./status/mcp";
import { runWatchLoop, type WatchEmitter } from "./status/watch";

import { buildImplementationPipelineSection } from "@datacore/observability/implementation-pipeline";

function makeCliOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    project: undefined,
    json: false,
    mcpTimeoutMs: 1000,
    watch: false,
    intervalSeconds: DEFAULT_WATCH_INTERVAL_SECONDS,
    maxIterations: null,
    ...overrides,
  };
}

describe("parseOptions", () => {
  test("defaults", () => {
    const options = parseOptions([]);
    expect(options.project).toBeUndefined();
    expect(options.json).toBe(false);
    expect(options.mcpTimeoutMs).toBeGreaterThan(0);
  });

  test("--project value", () => {
    const options = parseOptions(["--project", "datacore-platform"]);
    expect(options.project).toBe("datacore-platform");
  });

  test("--json sets flag", () => {
    const options = parseOptions(["--json"]);
    expect(options.json).toBe(true);
  });

  test("--mcp-timeout-ms validates positive integer", () => {
    expect(() => parseOptions(["--mcp-timeout-ms", "0"])).toThrow();
    expect(() => parseOptions(["--mcp-timeout-ms", "abc"])).toThrow();
    expect(parseOptions(["--mcp-timeout-ms", "5000"]).mcpTimeoutMs).toBe(5000);
  });

  test("unknown arg rejects", () => {
    expect(() => parseOptions(["--bogus"])).toThrow(/Unexpected argument/);
  });

  test("--help signals via custom error", () => {
    expect(() => parseOptions(["--help"])).toThrow(HelpRequested);
  });

  test("helpText is non-empty", () => {
    expect(helpText().length).toBeGreaterThan(0);
  });
});

describe("resolveConfig", () => {
  const envBase = {
    DATACORE_HTTP_PORT: "53123",
    CLAUDE_DESKTOP_TOKEN: "token-abc",
    DATACORE_HOME: "/tmp/dc",
    DATACORE_STATUS_PROJECT: "operator-selected-project",
  };

  test("derives URL and defaults", () => {
    const config = resolveConfig(envBase, makeCliOptions());
    expect(config.runtimeMcpUrl).toBe("http://127.0.0.1:53123/mcp");
    expect(config.project).toBe("operator-selected-project");
    expect(config.runtimeContainer).toMatch(/runtime/);
    expect(config.coordinatorContainer).toMatch(/coordinator/);
  });

  test("--project overrides status project env", () => {
    const config = resolveConfig(envBase, makeCliOptions({ project: "alt" }));
    expect(config.project).toBe("alt");
  });

  test("missing port throws", () => {
    expect(() =>
      resolveConfig(
        { ...envBase, DATACORE_HTTP_PORT: undefined },
        makeCliOptions(),
      ),
    ).toThrow(/DATACORE_HTTP_PORT/);
  });

  test("missing project throws", () => {
    expect(() =>
      resolveConfig(
        { ...envBase, DATACORE_STATUS_PROJECT: undefined },
        makeCliOptions(),
      ),
    ).toThrow();
  });
});

describe("isLiveByHeartbeat", () => {
  const nowMs = Date.parse("2026-05-04T12:00:00Z");

  test("missing heartbeat is not live", () => {
    const result = isLiveByHeartbeat({ agent_id: "x" }, nowMs);
    expect(result.live).toBe(false);
    expect(result.ageSeconds).toBe(null);
  });

  test("recent heartbeat within stale window is live", () => {
    const entry: PresenceEntry = {
      agent_id: "x",
      last_heartbeat_at: "2026-05-04T11:59:30Z",
      stale_after_seconds: 120,
    };
    const result = isLiveByHeartbeat(entry, nowMs);
    expect(result.live).toBe(true);
    expect(result.ageSeconds).toBe(30);
  });

  test("expired heartbeat is not live", () => {
    const entry: PresenceEntry = {
      agent_id: "x",
      last_heartbeat_at: "2026-05-04T11:00:00Z",
      stale_after_seconds: 120,
    };
    const result = isLiveByHeartbeat(entry, nowMs);
    expect(result.live).toBe(false);
    expect(result.ageSeconds).toBe(3600);
  });

  test("zero stale window is never live", () => {
    const entry: PresenceEntry = {
      agent_id: "x",
      last_heartbeat_at: "2026-05-04T12:00:00Z",
      stale_after_seconds: 0,
    };
    expect(isLiveByHeartbeat(entry, nowMs).live).toBe(false);
  });
});

describe("profileMatchesTask", () => {
  const project = "datacore-platform";
  const baseProfile: ExecutorProfile = {
    executor_id: "p1",
    target_agent: "agent-a",
    projects: ["datacore-platform"],
    phases: ["implementation"],
  };
  const baseTask: BriefingTask = {
    task_id: "t1",
    phase: "implementation",
    assigned_to: "agent-a",
  };

  test("exact match passes", () => {
    expect(profileMatchesTask(baseProfile, baseTask, project)).toBe(true);
  });

  test("project filter mismatch fails", () => {
    const task: BriefingTask = { ...baseTask };
    expect(profileMatchesTask(baseProfile, task, "different")).toBe(false);
  });

  test("project filter empty/null matches any project", () => {
    const profile: ExecutorProfile = { ...baseProfile, projects: null };
    expect(profileMatchesTask(profile, baseTask, "anything")).toBe(true);
    const empty: ExecutorProfile = { ...baseProfile, projects: [] };
    expect(profileMatchesTask(empty, baseTask, "anything")).toBe(true);
  });

  test("target_agent mismatch fails when task has assigned_to", () => {
    const task: BriefingTask = { ...baseTask, assigned_to: "agent-b" };
    expect(profileMatchesTask(baseProfile, task, project)).toBe(false);
  });

  test("task without assigned_to matches any target_agent", () => {
    const task: BriefingTask = { task_id: "t2", phase: "implementation" };
    expect(profileMatchesTask(baseProfile, task, project)).toBe(true);
  });

  test("task without phase matches phase-scoped profile like Coordinator router", () => {
    const task: BriefingTask = { task_id: "t-unphased", assigned_to: "agent-a" };
    expect(profileMatchesTask(baseProfile, task, project)).toBe(true);
  });

  test("phase mismatch fails", () => {
    const task: BriefingTask = { ...baseTask, phase: "review" };
    expect(profileMatchesTask(baseProfile, task, project)).toBe(false);
  });

  test("profile without phases or task_types matches any phase", () => {
    const profile: ExecutorProfile = { ...baseProfile, phases: null };
    const task: BriefingTask = { ...baseTask, phase: "anything" };
    expect(profileMatchesTask(profile, task, project)).toBe(true);
  });

  test("task_type filter applied when phases is null", () => {
    const profile: ExecutorProfile = {
      executor_id: "p2",
      target_agent: "agent-a",
      projects: null,
      phases: null,
      task_types: ["memory.compression"],
    };
    expect(
      profileMatchesTask(profile, { task_id: "t3", task_type: "memory.compression" }, project),
    ).toBe(true);
    expect(
      profileMatchesTask(profile, { task_id: "t4", task_type: "implementation" }, project),
    ).toBe(false);
  });

  test("phase and task_type filters are both applied when both are present", () => {
    const profile: ExecutorProfile = {
      executor_id: "p-both",
      target_agent: "agent-a",
      projects: ["datacore-platform"],
      phases: ["implementation"],
      task_types: ["auto-workflow.coordinator-proof"],
    };

    expect(
      profileMatchesTask(
        profile,
        {
          assigned_to: "agent-a",
          phase: "implementation",
          task_id: "t5",
          task_type: "auto-workflow.coordinator-proof",
        },
        project,
      ),
    ).toBe(true);
    expect(
      profileMatchesTask(
        profile,
        {
          assigned_to: "agent-a",
          phase: "implementation",
          task_id: "t6",
          task_type: "implementation",
        },
        project,
      ),
    ).toBe(false);
  });
});

describe("countCandidateProfiles", () => {
  const profiles: readonly ExecutorProfile[] = [
    { executor_id: "p1", target_agent: "a", projects: ["datacore-platform"], phases: ["implementation"] },
    { executor_id: "p2", target_agent: "a", projects: null, phases: ["review"] },
    { executor_id: "p3", target_agent: "b", projects: null, phases: ["implementation"] },
  ];
  test("matches multiple profiles for an unspecified agent", () => {
    const count = countCandidateProfiles(
      profiles,
      { task_id: "t", phase: "implementation" },
      "datacore-platform",
    );
    expect(count).toBe(2);
  });
  test("unphased task can match phase-scoped profile", () => {
    const count = countCandidateProfiles(
      profiles,
      { task_id: "t", assigned_to: "a" },
      "datacore-platform",
    );
    expect(count).toBe(2);
  });
  test("zero matches when phase has no profile", () => {
    const count = countCandidateProfiles(
      profiles,
      { task_id: "t", phase: "close", assigned_to: "a" },
      "datacore-platform",
    );
    expect(count).toBe(0);
  });
});

describe("bridgeStaleSkewSeconds", () => {
  test("returns 0 when bridge is newer than runtime", () => {
    const t = Date.parse("2026-05-04T12:00:00Z");
    expect(bridgeStaleSkewSeconds(t + 60000, t)).toBe(0);
  });
  test("returns positive seconds when runtime restarted later", () => {
    const t = Date.parse("2026-05-04T12:00:00Z");
    expect(bridgeStaleSkewSeconds(t, t + 90000)).toBe(90);
  });
  test("returns 0 when runtime time unknown", () => {
    expect(bridgeStaleSkewSeconds(Date.now(), null)).toBe(0);
  });
});

describe("redactCommandLineSecrets", () => {
  test("redacts Authorization bearer header variants", () => {
    expect(redactCommandLineSecrets("--header Authorization:Bearer token-1")).toBe(
      "--header Authorization:Bearer <redacted>",
    );
    expect(redactCommandLineSecrets("--header Authorization: Bearer token-2")).toBe(
      "--header Authorization: Bearer <redacted>",
    );
    expect(redactCommandLineSecrets("--header Authorization=Bearer token-3")).toBe(
      "--header Authorization=Bearer <redacted>",
    );
  });
});

describe("parsePsLine", () => {
  test("parses macOS lstart format", () => {
    const line = "  72397 Mon May  4 22:07:05 2026 npm exec mcp-remote http://x";
    const parsed = parsePsLine(line);
    expect(parsed).not.toBe(null);
    expect(parsed?.pid).toBe(72397);
    expect(parsed?.lstart).toBe("Mon May 4 22:07:05 2026");
    expect(parsed?.command).toContain("mcp-remote");
    expect(Number.isFinite(parsed?.startedAtMs ?? Number.NaN)).toBe(true);
  });
  test("parses first-party MCP bridge command lines", () => {
    const line =
      "  72398 Mon May  4 22:07:05 2026 bun /bundle/support/claude-desktop-datacore-mcp.js";
    const parsed = parsePsLine(line);
    expect(parsed).not.toBe(null);
    expect(parsed?.pid).toBe(72398);
    expect(parsed?.command).toContain("claude-desktop-datacore-mcp.js");
  });
  test("redacts bearer tokens from command line", () => {
    const line =
      "  72397 Mon May  4 22:07:05 2026 npm exec mcp-remote http://x --header Authorization:Bearer dc_secret_token";
    const parsed = parsePsLine(line);
    expect(parsed?.command).toContain("Authorization:Bearer <redacted>");
    expect(parsed?.command).not.toContain("dc_secret_token");
  });
  test("rejects unparseable lines", () => {
    expect(parsePsLine("garbage")).toBe(null);
    expect(parsePsLine("")).toBe(null);
  });
});

describe("buildWorkerSection", () => {
  const nowMs = Date.parse("2026-05-04T12:00:00Z");
  const briefingWorkers: readonly BriefingWorker[] = [
    { agent_id: "a", cli: "codex", model_alias: "x", registered: true, live: true },
    { agent_id: "b", cli: "copilot", model_alias: "y", registered: true, live: false },
  ];

  test("flags discrepancy when briefing reports live but no heartbeat", () => {
    const section = buildWorkerSection(briefingWorkers, [], nowMs);
    expect(section.briefingLiveCount).toBe(1);
    expect(section.heartbeatLiveCount).toBe(0);
    expect(section.notes.some((n) => n.includes("launcher-spawn best-effort"))).toBe(true);
  });

  test("counts heartbeat-live correctly", () => {
    const presence: readonly PresenceEntry[] = [
      { agent_id: "a", last_heartbeat_at: "2026-05-04T11:59:30Z", stale_after_seconds: 120 },
    ];
    const section = buildWorkerSection(briefingWorkers, presence, nowMs);
    expect(section.heartbeatLiveCount).toBe(1);
  });

  test("treats future heartbeats as not live", () => {
    const result = isLiveByHeartbeat(
      { agent_id: "a", last_heartbeat_at: "2026-05-04T12:00:30Z", stale_after_seconds: 120 },
      nowMs,
    );
    expect(result.live).toBe(false);
    expect(result.ageSeconds).toBe(-30);
  });

  test("reads only valid sanitized presence entries", () => {
    const root = mkdtempSync(join(tmpdir(), "datacore-status-presence-"));
    try {
      mkdirSync(join(root, "runtime"), { recursive: true });
      writeFileSync(
        join(root, "runtime", "worker-presence.json"),
        JSON.stringify({
          workers: [
            {
              agent_id: " codex@one ",
              last_heartbeat_at: "2026-05-04T11:59:30Z",
              pid: "123",
              stale_after_seconds: 120,
            },
            { agent_id: "" },
            { agent_id: "bad-stale", stale_after_seconds: 0 },
            { agent_id: "bad-heartbeat", last_heartbeat_at: 123 },
            "not-object",
          ],
        }),
        "utf8",
      );
      expect(readPresenceFile(root)).toEqual([
        {
          agent_id: "codex@one",
          last_heartbeat_at: "2026-05-04T11:59:30Z",
          pid: "123",
          stale_after_seconds: 120,
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

describe("buildTaskSection", () => {
  const profiles: readonly ExecutorProfile[] = [
    { executor_id: "p1", target_agent: "agent-a", projects: ["datacore-platform"], phases: ["implementation"] },
  ];
  test("marks task without matching executor as unresolvable", () => {
    const briefing = {
      active_tasks_by_phase: {
        implementation: [{ task_id: "t1", phase: "implementation", assigned_to: "agent-z" }],
      },
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform");
    expect(section.tasks).toHaveLength(1);
    expect(section.tasks[0].resolvable).toBe(false);
    expect(section.notes.some((n) => n.includes("front-door action cannot resolve"))).toBe(true);
  });
  test("marks task with at least one matching profile as resolvable", () => {
    const briefing = {
      active_tasks_by_phase: {
        implementation: [{ task_id: "t1", phase: "implementation", assigned_to: "agent-a" }],
      },
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform");
    expect(section.tasks[0].resolvable).toBe(true);
  });
  test("flat-maps tasks across phases and inherits phase name", () => {
    const briefing = {
      active_tasks_by_phase: {
        review: [{ task_id: "t2" }],
      },
    };
    const section = buildTaskSection(briefing, [], "datacore-platform");
    expect(section.tasks[0].phase).toBe("review");
  });
  test("does not treat the unphased bucket name as a lifecycle phase", () => {
    const briefing = {
      active_tasks_by_phase: {
        unphased: [{ task_id: "t3", assigned_to: "agent-a" }],
      },
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform");
    expect(section.tasks[0].phase).toBeUndefined();
    expect(section.tasks[0].resolvable).toBe(true);
  });
});

describe("buildLedgerSection", () => {
  test("counts open ledgers via open_items array length when present", () => {
    const payload = {
      count: 2,
      ledgers: [
        { ledger_id: "l1", status: "open", items: [{ status: "open" }], open_items: [{}] },
        { ledger_id: "l2", status: "closed", items: [], open_items: [] },
      ],
    };
    const section = buildLedgerSection(payload);
    expect(section.totalCount).toBe(2);
    expect(section.openCount).toBe(1);
  });
  test("falls back to items[].status when open_items absent", () => {
    const payload = {
      ledgers: [{ ledger_id: "l1", items: [{ status: "open" }, { status: "closed" }] }],
    };
    const section = buildLedgerSection(payload);
    expect(section.openCount).toBe(1);
  });
});

describe("buildBridgeSection", () => {
  test("notes when no bridge processes are present", () => {
    const runtime: ContainerInfo = {
      name: "rt",
      status: "running",
      startedAtMs: Date.now(),
      detail: "",
    };
    const section = buildBridgeSection([], runtime);
    expect(section.notes.some((n) => n.includes("no MCP bridge process"))).toBe(true);
  });
  test("flags stale bridges when runtime restarted later", () => {
    const tBridge = Date.parse("2026-05-04T10:00:00Z");
    const tRuntime = Date.parse("2026-05-04T11:00:00Z");
    const runtime: ContainerInfo = {
      name: "rt",
      status: "running",
      startedAtMs: tRuntime,
      detail: "",
    };
    const section = buildBridgeSection(
      [{ pid: 1, lstart: "x", startedAtMs: tBridge, command: "mcp-remote" }],
      runtime,
    );
    expect(section.staleBridges).toHaveLength(1);
    expect(section.staleBridges[0].skewSeconds).toBe(3600);
    expect(section.notes.some((n) => n.includes("older than the current runtime"))).toBe(true);
  });
});

describe("findEscalationReasonForTask", () => {
  test("returns escalation_reason for matching task_id", () => {
    const blockers = [
      { task_id: "t1", category: "task_blocked", reason: "x", escalation_reason: "no profile match" },
      { task_id: "t2", category: "task_blocked", reason: "y" },
    ];
    expect(findEscalationReasonForTask(blockers, "t1")).toBe("no profile match");
  });

  test("returns undefined when task has no escalation_reason", () => {
    const blockers = [{ task_id: "t1", category: "task_blocked", reason: "x" }];
    expect(findEscalationReasonForTask(blockers, "t1")).toBeUndefined();
  });

  test("returns undefined when no blocker matches the task", () => {
    const blockers = [{ task_id: "t1", category: "task_blocked", reason: "x", escalation_reason: "r" }];
    expect(findEscalationReasonForTask(blockers, "t2")).toBeUndefined();
  });

  test("ignores non-string escalation_reason", () => {
    const blockers = [{ task_id: "t1", category: "task_blocked", reason: "x", escalation_reason: 42 }];
    expect(findEscalationReasonForTask(blockers, "t1")).toBeUndefined();
  });

  test("trims and returns first matching escalation_reason when multiple blockers exist", () => {
    const blockers = [
      { task_id: "t1", category: "task_blocked", reason: "x", escalation_reason: "  trimmed reason  " },
      { task_id: "t1", category: "no_eligible_worker", reason: "y", escalation_reason: "second" },
    ];
    expect(findEscalationReasonForTask(blockers, "t1")).toBe("trimmed reason");
  });
});

describe("computeExitCode", () => {
  test("OK when no unresolvable tasks", () => {
    const report: StatusReport = {
      project: "datacore-platform",
      workers: {
        label: "WORKERS",
        registeredCount: 0,
        briefingLiveCount: 0,
        heartbeatLiveCount: 0,
        hasAuthoritativeLiveness: false,
        livenessStateCounts: {
          [LIVENESS_STATE_HEARTBEAT_INVALID]: 0,
          [LIVENESS_STATE_HEARTBEAT_LIVE]: 0,
          [LIVENESS_STATE_HEARTBEAT_STALE]: 0,
          [LIVENESS_STATE_LAUNCHER_HINT]: 0,
          [LIVENESS_STATE_NOT_LIVE]: 0,
        },
        workers: [],
        notes: [],
      },
      tasks: { label: "TASKS", activeCount: 0, tasks: [], executorProfileCount: 0, notes: [] },
      implementationPipeline: buildImplementationPipelineSection({ taskRows: [], tasks: [], teamStates: [] }),
      ledgers: { label: "LEDGERS", totalCount: 0, openCount: 0, ledgers: [], notes: [] },
      bridge: {
        label: "BRIDGE",
        bridges: [],
        runtimeContainer: { name: "rt", status: "running", startedAtMs: 0, detail: "" },
        staleBridges: [],
        notes: [],
      },
    };
    expect(computeExitCode(report)).toBe(EXIT_OK);
  });
  test("unresolvable triggers exit 1", () => {
    const report: StatusReport = {
      project: "datacore-platform",
      workers: {
        label: "WORKERS",
        registeredCount: 0,
        briefingLiveCount: 0,
        heartbeatLiveCount: 0,
        hasAuthoritativeLiveness: false,
        livenessStateCounts: {
          [LIVENESS_STATE_HEARTBEAT_INVALID]: 0,
          [LIVENESS_STATE_HEARTBEAT_LIVE]: 0,
          [LIVENESS_STATE_HEARTBEAT_STALE]: 0,
          [LIVENESS_STATE_LAUNCHER_HINT]: 0,
          [LIVENESS_STATE_NOT_LIVE]: 0,
        },
        workers: [],
        notes: [],
      },
      tasks: {
        label: "TASKS",
        activeCount: 1,
        tasks: [{
          task_id: "t",
          phase: undefined,
          status: undefined,
          assigned_to: undefined,
          candidateProfileCount: 0,
          resolvable: false,
          resolutionHint: "",
          lifecycleBlockers: [],
          lifecycleReady: undefined,
        }],
        executorProfileCount: 0,
        notes: [],
      },
      implementationPipeline: buildImplementationPipelineSection({ taskRows: [], tasks: [], teamStates: [] }),
      ledgers: { label: "LEDGERS", totalCount: 0, openCount: 0, ledgers: [], notes: [] },
      bridge: {
        label: "BRIDGE",
        bridges: [],
        runtimeContainer: { name: "rt", status: "running", startedAtMs: 0, detail: "" },
        staleBridges: [],
        notes: [],
      },
    };
    expect(computeExitCode(report)).toBe(EXIT_HAS_UNRESOLVABLE_BLOCKER);
  });
});

describe("isValidLivenessState", () => {
  test("accepts every enum value", () => {
    for (const state of LIVENESS_STATES_ALL) {
      expect(isValidLivenessState(state)).toBe(true);
    }
  });
  test("rejects unknown strings, non-strings, and undefined", () => {
    expect(isValidLivenessState("alive")).toBe(false);
    expect(isValidLivenessState("")).toBe(false);
    expect(isValidLivenessState(undefined)).toBe(false);
    expect(isValidLivenessState(null)).toBe(false);
    expect(isValidLivenessState(42)).toBe(false);
    expect(isValidLivenessState({})).toBe(false);
  });
});

describe("buildWorkerSection authoritative liveness", () => {
  const nowMs = Date.parse("2026-05-04T12:00:00Z");

  test("hasAuthoritativeLiveness becomes true when at least one worker carries liveness_state", () => {
    const workers: BriefingWorker[] = [
      { agent_id: "a", registered: true, live: true, liveness_state: LIVENESS_STATE_HEARTBEAT_LIVE },
      { agent_id: "b", registered: true, live: false },
    ];
    const section = buildWorkerSection(workers, [], nowMs);
    expect(section.hasAuthoritativeLiveness).toBe(true);
    expect(section.livenessStateCounts[LIVENESS_STATE_HEARTBEAT_LIVE]).toBe(1);
    expect(section.livenessStateCounts[LIVENESS_STATE_NOT_LIVE]).toBe(0);
  });

  test("falls back to heartbeat path when no worker carries liveness_state", () => {
    const workers: BriefingWorker[] = [
      { agent_id: "a", registered: true, live: false },
      { agent_id: "b", registered: true, live: false },
    ];
    const section = buildWorkerSection(workers, [], nowMs);
    expect(section.hasAuthoritativeLiveness).toBe(false);
    for (const state of LIVENESS_STATES_ALL) {
      expect(section.livenessStateCounts[state]).toBe(0);
    }
  });

  test("ignores invalid liveness_state strings without flipping hasAuthoritativeLiveness", () => {
    const workers: BriefingWorker[] = [
      { agent_id: "a", registered: true, live: false, liveness_state: "bogus" },
    ];
    const section = buildWorkerSection(workers, [], nowMs);
    expect(section.hasAuthoritativeLiveness).toBe(false);
    expect(section.workers[0].livenessState).toBeUndefined();
  });

  test("emits launcher_hint note when any worker is in that state", () => {
    const workers: BriefingWorker[] = [
      { agent_id: "a", registered: true, live: true, liveness_state: LIVENESS_STATE_LAUNCHER_HINT },
    ];
    const section = buildWorkerSection(workers, [], nowMs);
    expect(section.notes.some((n) => n.includes("launcher_hint state"))).toBe(true);
  });

  test("emits heartbeat_stale note when any worker is in that state", () => {
    const workers: BriefingWorker[] = [
      { agent_id: "a", registered: true, live: false, liveness_state: LIVENESS_STATE_HEARTBEAT_STALE },
    ];
    const section = buildWorkerSection(workers, [], nowMs);
    expect(section.notes.some((n) => n.includes("heartbeat_stale state"))).toBe(true);
  });

  test("emits no-live note when authoritative count of heartbeat_live is zero", () => {
    const workers: BriefingWorker[] = [
      { agent_id: "a", registered: true, live: false, liveness_state: LIVENESS_STATE_NOT_LIVE },
    ];
    const section = buildWorkerSection(workers, [], nowMs);
    expect(section.notes.some((n) => n.includes("no worker reports heartbeat_live"))).toBe(true);
  });

  test("trims and surfaces liveness_reason when present and non-empty", () => {
    const workers: BriefingWorker[] = [
      {
        agent_id: "a",
        registered: true,
        live: true,
        liveness_state: LIVENESS_STATE_HEARTBEAT_LIVE,
        liveness_reason: "  recent pickup  ",
      },
      {
        agent_id: "b",
        registered: true,
        live: false,
        liveness_state: LIVENESS_STATE_NOT_LIVE,
        liveness_reason: "   ",
      },
    ];
    const section = buildWorkerSection(workers, [], nowMs);
    expect(section.workers[0].livenessReason).toBe("recent pickup");
    expect(section.workers[1].livenessReason).toBeUndefined();
  });
});

describe("parseOptions watch flags", () => {
  test("--watch enables watch with default interval", () => {
    const options = parseOptions(["--watch"]);
    expect(options.watch).toBe(true);
    expect(options.intervalSeconds).toBe(DEFAULT_WATCH_INTERVAL_SECONDS);
    expect(options.maxIterations).toBe(null);
  });

  test("-w short form enables watch", () => {
    const options = parseOptions(["-w"]);
    expect(options.watch).toBe(true);
  });

  test("--interval-seconds parses positive integer in range", () => {
    const options = parseOptions(["--watch", "--interval-seconds", "30"]);
    expect(options.intervalSeconds).toBe(30);
  });

  test("--interval-seconds rejects below MIN_WATCH_INTERVAL_SECONDS", () => {
    expect(() => parseOptions(["--watch", "--interval-seconds", "0"])).toThrow();
  });

  test("--interval-seconds rejects above MAX_WATCH_INTERVAL_SECONDS", () => {
    expect(() =>
      parseOptions(["--watch", "--interval-seconds", String(MAX_WATCH_INTERVAL_SECONDS + 1)]),
    ).toThrow();
  });

  test("--interval-seconds rejects non-integer", () => {
    expect(() => parseOptions(["--watch", "--interval-seconds", "5.5"])).toThrow();
    expect(() => parseOptions(["--watch", "--interval-seconds", "abc"])).toThrow();
  });

  test("--max-iterations requires --watch", () => {
    expect(() => parseOptions(["--max-iterations", "3"])).toThrow(/requires --watch/);
  });

  test("--max-iterations parses positive integer with --watch", () => {
    const options = parseOptions(["--watch", "--max-iterations", "3"]);
    expect(options.maxIterations).toBe(3);
  });

  test("--max-iterations rejects zero", () => {
    expect(() => parseOptions(["--watch", "--max-iterations", "0"])).toThrow();
  });

  test("interval bounds constants are sane", () => {
    expect(MIN_WATCH_INTERVAL_SECONDS).toBeGreaterThanOrEqual(1);
    expect(MAX_WATCH_INTERVAL_SECONDS).toBeGreaterThan(MIN_WATCH_INTERVAL_SECONDS);
    expect(DEFAULT_WATCH_INTERVAL_SECONDS).toBeGreaterThanOrEqual(MIN_WATCH_INTERVAL_SECONDS);
    expect(DEFAULT_WATCH_INTERVAL_SECONDS).toBeLessThanOrEqual(MAX_WATCH_INTERVAL_SECONDS);
  });
});

describe("runWatchLoop", () => {
  function makeReport(project: string): StatusReport {
    return {
      project,
      workers: {
        label: "WORKERS",
        registeredCount: 0,
        briefingLiveCount: 0,
        heartbeatLiveCount: 0,
        hasAuthoritativeLiveness: false,
        livenessStateCounts: {
          [LIVENESS_STATE_HEARTBEAT_INVALID]: 0,
          [LIVENESS_STATE_HEARTBEAT_LIVE]: 0,
          [LIVENESS_STATE_HEARTBEAT_STALE]: 0,
          [LIVENESS_STATE_LAUNCHER_HINT]: 0,
          [LIVENESS_STATE_NOT_LIVE]: 0,
        },
        workers: [],
        notes: [],
      },
      tasks: { label: "TASKS", activeCount: 0, tasks: [], executorProfileCount: 0, notes: [] },
      implementationPipeline: buildImplementationPipelineSection({ taskRows: [], tasks: [], teamStates: [] }),
      ledgers: { label: "LEDGERS", totalCount: 0, openCount: 0, ledgers: [], notes: [] },
      bridge: {
        label: "BRIDGE",
        bridges: [],
        runtimeContainer: { name: "rt", status: "running", startedAtMs: 0, detail: "" },
        staleBridges: [],
        notes: [],
      },
    };
  }

  function makeConfig(project: string): ResolvedConfig {
    return {
      project,
      runtimeMcpUrl: "http://x/mcp",
      bearerToken: "t",
      datacoreHome: "/tmp",
      runtimeContainer: "rt",
      coordinatorContainer: "co",
      mcpTimeoutMs: 1000,
      json: false,
    };
  }

  test("iterates exactly maxIterations times when no error", async () => {
    const reports: StatusReport[] = [];
    const errors: string[] = [];
    const emitter: WatchEmitter = {
      onReport: (report) => reports.push(report),
      onError: (message) => errors.push(message),
    };
    const noopSleep = async (_ms: number, _signal: AbortSignal) => {};
    const last = await runWatchLoop(
      makeConfig("datacore-platform"),
      {
        intervalMs: 1,
        maxIterations: 3,
        stopSignal: new AbortController().signal,
        sleep: noopSleep,
        nowIso: () => "2026-05-05T00:00:00.000Z",
      },
      emitter,
      async () => makeReport("datacore-platform"),
    );
    expect(reports).toHaveLength(3);
    expect(errors).toHaveLength(0);
    expect(last?.project).toBe("datacore-platform");
  });

  test("calls onError on poll failure but continues looping", async () => {
    const reports: StatusReport[] = [];
    const errors: string[] = [];
    const emitter: WatchEmitter = {
      onReport: (report) => reports.push(report),
      onError: (message) => errors.push(message),
    };
    const noopSleep = async () => {};
    let call = 0;
    const last = await runWatchLoop(
      makeConfig("datacore-platform"),
      {
        intervalMs: 1,
        maxIterations: 3,
        stopSignal: new AbortController().signal,
        sleep: noopSleep,
      },
      emitter,
      async () => {
        call += 1;
        if (call === 2) throw new Error("simulated");
        return makeReport("datacore-platform");
      },
    );
    expect(reports).toHaveLength(2);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBe("simulated");
    expect(last).not.toBe(null);
  });

  test("returns null when every poll fails", async () => {
    const reports: StatusReport[] = [];
    const errors: string[] = [];
    const emitter: WatchEmitter = {
      onReport: (r) => reports.push(r),
      onError: (m) => errors.push(m),
    };
    const last = await runWatchLoop(
      makeConfig("datacore-platform"),
      {
        intervalMs: 1,
        maxIterations: 2,
        stopSignal: new AbortController().signal,
        sleep: async () => {},
      },
      emitter,
      async () => {
        throw new Error("always fails");
      },
    );
    expect(reports).toHaveLength(0);
    expect(errors).toHaveLength(2);
    expect(last).toBe(null);
  });

  test("stops early when stopSignal aborts before sleep returns", async () => {
    const controller = new AbortController();
    const reports: StatusReport[] = [];
    const errors: string[] = [];
    const emitter: WatchEmitter = {
      onReport: (report) => {
        reports.push(report);
        controller.abort();
      },
      onError: (m) => errors.push(m),
    };
    const last = await runWatchLoop(
      makeConfig("datacore-platform"),
      {
        intervalMs: 1,
        maxIterations: null,
        stopSignal: controller.signal,
        sleep: async () => {},
      },
      emitter,
      async () => makeReport("datacore-platform"),
    );
    expect(reports).toHaveLength(1);
    expect(last?.project).toBe("datacore-platform");
  });

  test("does not invoke buildOnce when stopSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const last = await runWatchLoop(
      makeConfig("datacore-platform"),
      {
        intervalMs: 1,
        maxIterations: null,
        stopSignal: controller.signal,
        sleep: async () => {},
      },
      { onReport: () => {}, onError: () => {} },
      async () => {
        calls += 1;
        return makeReport("datacore-platform");
      },
    );
    expect(calls).toBe(0);
    expect(last).toBe(null);
  });
});

describe("isValidLifecycleBlockerCategory", () => {
  test("accepts every enum value", () => {
    for (const category of LIFECYCLE_BLOCKER_CATEGORIES_ALL) {
      expect(isValidLifecycleBlockerCategory(category)).toBe(true);
    }
  });
  test("rejects unknown strings, non-strings, and undefined", () => {
    expect(isValidLifecycleBlockerCategory("blocked")).toBe(false);
    expect(isValidLifecycleBlockerCategory("")).toBe(false);
    expect(isValidLifecycleBlockerCategory(undefined)).toBe(false);
    expect(isValidLifecycleBlockerCategory(null)).toBe(false);
    expect(isValidLifecycleBlockerCategory(42)).toBe(false);
  });
});

describe("FRONT_DOOR_RESOLVABLE_BLOCKER_CATEGORIES", () => {
  // The set used to be "everything except no_eligible_worker". It is now
  // "everything the FRONT DOOR can actually resolve", which is a different and
  // narrower idea. unsubstantiated_evidence and rework_ignored_verdict are both
  // resolvable only by the worker recording what it did -- no operator action
  // clears them -- so they are excluded by design rather than by oversight.
  const WORKER_ONLY = new Set<string>([
    "no_eligible_worker",
    "unsubstantiated_evidence",
    "rework_ignored_verdict",
  ]);

  test("excludes exactly the categories no front-door action can clear", () => {
    for (const category of LIFECYCLE_BLOCKER_CATEGORIES_ALL) {
      expect(FRONT_DOOR_RESOLVABLE_BLOCKER_CATEGORIES.has(category)).toBe(!WORKER_ONLY.has(category));
    }
  });

  test("no_eligible_worker is still excluded", () => {
    expect(FRONT_DOOR_RESOLVABLE_BLOCKER_CATEGORIES.has(LIFECYCLE_BLOCKER_CATEGORY_NO_ELIGIBLE_WORKER)).toBe(false);
  });

  test("size tracks the all-categories list minus the worker-only ones", () => {
    expect(FRONT_DOOR_RESOLVABLE_BLOCKER_CATEGORIES.size).toBe(
      LIFECYCLE_BLOCKER_CATEGORIES_ALL.filter((c) => !WORKER_ONLY.has(c)).length,
    );
  });
});

describe("parseLifecycleBlocker", () => {
  test("happy path with category and reason only", () => {
    const blocker = parseLifecycleBlocker({
      category: LIFECYCLE_BLOCKER_CATEGORY_TASK_BLOCKED,
      reason: "task is blocked",
    });
    expect(blocker?.category).toBe(LIFECYCLE_BLOCKER_CATEGORY_TASK_BLOCKED);
    expect(blocker?.reason).toBe("task is blocked");
    expect(blocker?.escalation_reason).toBeUndefined();
    expect(blocker?.missing_evidence).toBeUndefined();
    expect(blocker?.related_task_id).toBeUndefined();
  });

  test("preserves all optional fields when present", () => {
    const blocker = parseLifecycleBlocker({
      category: LIFECYCLE_BLOCKER_CATEGORY_TASK_BLOCKED,
      reason: "task is blocked",
      escalation_reason: "no profile match",
      missing_evidence: ["spec.md", "plan.md"],
      related_task_id: "parent-1",
    });
    expect(blocker?.escalation_reason).toBe("no profile match");
    expect(blocker?.missing_evidence).toEqual(["spec.md", "plan.md"]);
    expect(blocker?.related_task_id).toBe("parent-1");
  });

  test("trims string fields", () => {
    const blocker = parseLifecycleBlocker({
      category: LIFECYCLE_BLOCKER_CATEGORY_MISSING_REVIEW_VERDICT,
      reason: "  needs verdict  ",
      escalation_reason: "  esc  ",
      related_task_id: "  related-1  ",
    });
    expect(blocker?.reason).toBe("needs verdict");
    expect(blocker?.escalation_reason).toBe("esc");
    expect(blocker?.related_task_id).toBe("related-1");
  });

  test("returns undefined for unknown category", () => {
    expect(
      parseLifecycleBlocker({ category: "weird_thing", reason: "x" }),
    ).toBeUndefined();
  });

  test("returns undefined for missing reason", () => {
    expect(
      parseLifecycleBlocker({ category: LIFECYCLE_BLOCKER_CATEGORY_TASK_BLOCKED }),
    ).toBeUndefined();
  });

  test("returns undefined for empty/whitespace reason", () => {
    expect(
      parseLifecycleBlocker({
        category: LIFECYCLE_BLOCKER_CATEGORY_TASK_BLOCKED,
        reason: "   ",
      }),
    ).toBeUndefined();
  });

  test("filters non-string entries from missing_evidence", () => {
    const blocker = parseLifecycleBlocker({
      category: LIFECYCLE_BLOCKER_CATEGORY_MISSING_REQUIRED_EVIDENCE,
      reason: "missing evidence",
      missing_evidence: ["valid", 42, "  ", null, "  trimmed  "],
    });
    expect(blocker?.missing_evidence).toEqual(["valid", "trimmed"]);
  });

  test("returns undefined for null/non-object input", () => {
    expect(parseLifecycleBlocker(null)).toBeUndefined();
    expect(parseLifecycleBlocker(undefined)).toBeUndefined();
  });
});

describe("extractLifecycleReadinessForTask", () => {
  const teamStates = [
    {
      task_id: "t1",
      lifecycle_readiness: {
        ready: false,
        blockers: [
          { category: LIFECYCLE_BLOCKER_CATEGORY_MISSING_LESSON_CAPTURE, reason: "needs lesson" },
          { category: LIFECYCLE_BLOCKER_CATEGORY_TASK_BLOCKED, reason: "is blocked", escalation_reason: "no profile" },
        ],
      },
    },
    {
      task_id: "t2",
      lifecycle_readiness: { ready: true, blockers: [] },
    },
    {
      task_id: "t3",
      lifecycle_readiness: {
        ready: false,
        blockers: [
          { category: "totally_made_up", reason: "should be filtered" },
          { category: LIFECYCLE_BLOCKER_CATEGORY_ACTIVE_REWORK, reason: "in rework" },
        ],
      },
    },
  ];

  test("returns matching task's blockers + ready", () => {
    const result = extractLifecycleReadinessForTask(teamStates, "t1");
    expect(result.ready).toBe(false);
    expect(result.blockers).toHaveLength(2);
    expect(result.blockers[0].category).toBe(LIFECYCLE_BLOCKER_CATEGORY_MISSING_LESSON_CAPTURE);
    expect(result.blockers[1].escalation_reason).toBe("no profile");
  });

  test("returns ready=true with empty blockers", () => {
    const result = extractLifecycleReadinessForTask(teamStates, "t2");
    expect(result.ready).toBe(true);
    expect(result.blockers).toHaveLength(0);
  });

  test("filters invalid blockers but preserves valid ones", () => {
    const result = extractLifecycleReadinessForTask(teamStates, "t3");
    expect(result.blockers).toHaveLength(1);
    expect(result.blockers[0].category).toBe(LIFECYCLE_BLOCKER_CATEGORY_ACTIVE_REWORK);
  });

  test("returns empty result when task is missing from team states", () => {
    const result = extractLifecycleReadinessForTask(teamStates, "t999");
    expect(result.blockers).toHaveLength(0);
    expect(result.ready).toBeUndefined();
  });

  test("returns empty result when team state has no lifecycle_readiness", () => {
    const states = [{ task_id: "t1" }];
    const result = extractLifecycleReadinessForTask(states, "t1");
    expect(result.blockers).toHaveLength(0);
    expect(result.ready).toBeUndefined();
  });

  test("handles missing blockers array gracefully", () => {
    const states = [{ task_id: "t1", lifecycle_readiness: { ready: true } }];
    const result = extractLifecycleReadinessForTask(states, "t1");
    expect(result.blockers).toHaveLength(0);
    expect(result.ready).toBe(true);
  });
});

describe("buildTaskSection lifecycle blockers", () => {
  const profiles: readonly ExecutorProfile[] = [
    { executor_id: "p1", target_agent: "agent-a", projects: ["datacore-platform"], phases: ["close"] },
  ];

  test("populates lifecycleBlockers from briefing.task_team_states", () => {
    const briefing = {
      active_tasks_by_phase: {
        close: [{ task_id: "t1", phase: "close", assigned_to: "agent-a" }],
      },
      task_team_states: [
        {
          task_id: "t1",
          lifecycle_readiness: {
            ready: false,
            blockers: [
              {
                category: LIFECYCLE_BLOCKER_CATEGORY_MISSING_LESSON_CAPTURE,
                reason: "needs lesson before close",
              },
            ],
          },
        },
      ],
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform");
    expect(section.tasks[0].lifecycleBlockers).toHaveLength(1);
    expect(section.tasks[0].lifecycleBlockers[0].category).toBe(
      LIFECYCLE_BLOCKER_CATEGORY_MISSING_LESSON_CAPTURE,
    );
    expect(section.tasks[0].lifecycleReady).toBe(false);
  });

  test("leaves lifecycleBlockers empty when team state is missing", () => {
    const briefing = {
      active_tasks_by_phase: {
        close: [{ task_id: "t1", phase: "close", assigned_to: "agent-a" }],
      },
      task_team_states: [],
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform");
    expect(section.tasks[0].lifecycleBlockers).toHaveLength(0);
    expect(section.tasks[0].lifecycleReady).toBeUndefined();
  });

  test("works without task_team_states key (older Runtime versions)", () => {
    const briefing = {
      active_tasks_by_phase: {
        close: [{ task_id: "t1", phase: "close", assigned_to: "agent-a" }],
      },
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform");
    expect(section.tasks[0].lifecycleBlockers).toHaveLength(0);
  });
});
// ─── ADR 0021 — executor-capability projection (CLI side) ─────────────────


import {
  DEFAULT_PROJECTION_MAX_AGE_SECONDS,
  PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_UNKNOWN,
  PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH,
  PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
  PREFLIGHT_UNKNOWN_REASON_MALFORMED,
  PREFLIGHT_UNKNOWN_REASON_MISSING,
  PREFLIGHT_UNKNOWN_REASON_STALE,
  PROJECTION_CONTRACT_V1,
  PROJECTION_FILE_RELATIVE,
  PROJECTION_PATH_ENV,
  PROJECTION_MAX_AGE_ENV,
  type ExecutorCapabilityProjection,
} from "./status/contracts";
import {
  evaluateDispatchPreflight,
  evaluateProjectionMatch,
  parseProjectionPayload,
  readExecutorCapabilityProjection,
  resolveProjectionMaxAgeSeconds,
  resolveProjectionPath,
  type ProjectionReadResult,
} from "./status/preflight";


function makeProjection(overrides: Partial<ExecutorCapabilityProjection> = {}): ExecutorCapabilityProjection {
  return {
    capabilities: [
      {
        phases: ["implementation"],
        profile_id: "p1",
        projects: ["datacore-platform"],
        target_agent: "agent-a",
        task_types: null,
      },
    ],
    contract: PROJECTION_CONTRACT_V1,
    generated_at: "2026-05-05T12:00:00Z",
    source: {
      coordinator_agent_id: "coordinator-test",
      executor_config_path: "/etc/coordinator/profiles.json",
    },
    ...overrides,
  };
}

function withTempDir<T>(body: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "dc-cli-projection-"));
  try {
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("resolveProjectionPath", () => {
  test("returns env override when set", () => {
    const path = resolveProjectionPath(
      { [PROJECTION_PATH_ENV]: "/custom/path.json" },
      "/var/lib/dc",
    );
    expect(path).toBe("/custom/path.json");
  });
  test("trims env override", () => {
    const path = resolveProjectionPath(
      { [PROJECTION_PATH_ENV]: "  /custom.json  " },
      "/var/lib/dc",
    );
    expect(path).toBe("/custom.json");
  });
  test("falls back to datacoreHome + relative when env is unset", () => {
    const path = resolveProjectionPath({}, "/var/lib/dc");
    expect(path).toBe(join("/var/lib/dc", PROJECTION_FILE_RELATIVE));
  });
  test("falls back to datacoreHome when env override is empty", () => {
    const path = resolveProjectionPath(
      { [PROJECTION_PATH_ENV]: "   " },
      "/var/lib/dc",
    );
    expect(path).toBe(join("/var/lib/dc", PROJECTION_FILE_RELATIVE));
  });
});

describe("resolveProjectionMaxAgeSeconds", () => {
  test("returns default when unset", () => {
    expect(resolveProjectionMaxAgeSeconds({})).toBe(DEFAULT_PROJECTION_MAX_AGE_SECONDS);
  });
  test("parses valid positive integer", () => {
    expect(resolveProjectionMaxAgeSeconds({ [PROJECTION_MAX_AGE_ENV]: "120" })).toBe(120);
  });
  test("falls back to default on non-integer", () => {
    expect(resolveProjectionMaxAgeSeconds({ [PROJECTION_MAX_AGE_ENV]: "abc" })).toBe(
      DEFAULT_PROJECTION_MAX_AGE_SECONDS,
    );
  });
  test("falls back to default on zero", () => {
    expect(resolveProjectionMaxAgeSeconds({ [PROJECTION_MAX_AGE_ENV]: "0" })).toBe(
      DEFAULT_PROJECTION_MAX_AGE_SECONDS,
    );
  });
  test("falls back to default on negative", () => {
    expect(resolveProjectionMaxAgeSeconds({ [PROJECTION_MAX_AGE_ENV]: "-10" })).toBe(
      DEFAULT_PROJECTION_MAX_AGE_SECONDS,
    );
  });
});

describe("parseProjectionPayload", () => {
  test("happy path", () => {
    const result = parseProjectionPayload(makeProjection());
    expect("projection" in result).toBe(true);
    if ("projection" in result) {
      expect(result.projection.capabilities).toHaveLength(1);
      expect(result.projection.capabilities[0].profile_id).toBe("p1");
    }
  });
  test("rejects null", () => {
    expect(parseProjectionPayload(null)).toEqual({ invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE });
  });
  test("rejects array (not object)", () => {
    expect(parseProjectionPayload([])).toEqual({ invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE });
  });
  test("rejects unknown contract version", () => {
    const bad = { ...makeProjection(), contract: "executor_capability_projection_v999" };
    expect(parseProjectionPayload(bad)).toEqual({
      invalid: PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH,
    });
  });
  test("rejects missing required source field", () => {
    const bad = { ...makeProjection(), source: { coordinator_agent_id: "x" } };
    expect(parseProjectionPayload(bad)).toEqual({
      invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
    });
  });
  test("rejects capability with non-string profile_id", () => {
    const bad = makeProjection({
      capabilities: [
        // @ts-expect-error testing invalid shape on purpose
        { profile_id: 42, target_agent: "a", projects: null, phases: null, task_types: null },
      ],
    });
    expect(parseProjectionPayload(bad)).toEqual({
      invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
    });
  });
  test("rejects allowlist with empty-string entry", () => {
    const bad = makeProjection({
      capabilities: [
        {
          phases: null,
          profile_id: "p",
          projects: ["datacore-platform", ""],
          target_agent: "a",
          task_types: null,
        },
      ],
    });
    expect(parseProjectionPayload(bad)).toEqual({
      invalid: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
    });
  });
  test("preserves null allowlists (matches-any)", () => {
    const result = parseProjectionPayload(
      makeProjection({
        capabilities: [
          {
            phases: null,
            profile_id: "wild",
            projects: null,
            target_agent: "a",
            task_types: null,
          },
        ],
      }),
    );
    expect("projection" in result).toBe(true);
    if ("projection" in result) {
      expect(result.projection.capabilities[0].projects).toBe(null);
      expect(result.projection.capabilities[0].phases).toBe(null);
    }
  });
});

describe("readExecutorCapabilityProjection", () => {
  test("ok path: parses fresh projection", () => {
    withTempDir((dir) => {
      const path = join(dir, "projection.json");
      writeFileSync(path, JSON.stringify(makeProjection()), "utf8");
      const nowMs = Date.parse("2026-05-05T12:00:30Z");
      const result = readExecutorCapabilityProjection(path, 60, nowMs);
      expect(result.projection).toBeDefined();
      expect(result.unknownReason).toBeUndefined();
      expect(result.path).toBe(path);
    });
  });
  test("missing file → unknown:missing", () => {
    withTempDir((dir) => {
      const result = readExecutorCapabilityProjection(
        join(dir, "absent.json"),
        60,
        Date.now(),
      );
      expect(result.projection).toBeUndefined();
      expect(result.unknownReason).toBe(PREFLIGHT_UNKNOWN_REASON_MISSING);
    });
  });
  test("malformed JSON → unknown:malformed", () => {
    withTempDir((dir) => {
      const path = join(dir, "broken.json");
      writeFileSync(path, "{not json", "utf8");
      const result = readExecutorCapabilityProjection(path, 60, Date.now());
      expect(result.unknownReason).toBe(PREFLIGHT_UNKNOWN_REASON_MALFORMED);
    });
  });
  test("invalid shape → unknown:invalid_shape", () => {
    withTempDir((dir) => {
      const path = join(dir, "wrong.json");
      writeFileSync(path, JSON.stringify({ contract: "x", capabilities: [] }), "utf8");
      const result = readExecutorCapabilityProjection(path, 60, Date.now());
      expect(result.unknownReason).toBe(PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE);
    });
  });
  test("contract version mismatch → unknown:contract_mismatch", () => {
    withTempDir((dir) => {
      const path = join(dir, "v999.json");
      const bad = { ...makeProjection(), contract: "executor_capability_projection_v999" };
      writeFileSync(path, JSON.stringify(bad), "utf8");
      const result = readExecutorCapabilityProjection(path, 60, Date.now());
      expect(result.unknownReason).toBe(PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH);
    });
  });
  test("stale beyond threshold → unknown:stale", () => {
    withTempDir((dir) => {
      const path = join(dir, "stale.json");
      writeFileSync(path, JSON.stringify(makeProjection()), "utf8");
      // generated_at is 12:00:00Z; nowMs is 12:05:00Z; threshold 60s.
      const nowMs = Date.parse("2026-05-05T12:05:00Z");
      const result = readExecutorCapabilityProjection(path, 60, nowMs);
      expect(result.unknownReason).toBe(PREFLIGHT_UNKNOWN_REASON_STALE);
    });
  });
  test("invalid generated_at → unknown:invalid_shape", () => {
    withTempDir((dir) => {
      const path = join(dir, "bad-time.json");
      const bad = { ...makeProjection(), generated_at: "not-a-time" };
      writeFileSync(path, JSON.stringify(bad), "utf8");
      const result = readExecutorCapabilityProjection(path, 60, Date.now());
      expect(result.unknownReason).toBe(PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE);
    });
  });
});

describe("evaluateProjectionMatch", () => {
  const projection = makeProjection();

  test("ok when capability matches all dimensions", () => {
    const matched = evaluateProjectionMatch(
      projection,
      { task_id: "t1", phase: "implementation", assigned_to: "agent-a" },
      "datacore-platform",
    );
    expect(matched).toBe(true);
  });
  test("blocked when project mismatches", () => {
    const matched = evaluateProjectionMatch(
      projection,
      { task_id: "t1", phase: "implementation", assigned_to: "agent-a" },
      "different",
    );
    expect(matched).toBe(false);
  });
  test("blocked when target_agent mismatches", () => {
    const matched = evaluateProjectionMatch(
      projection,
      { task_id: "t1", phase: "implementation", assigned_to: "agent-z" },
      "datacore-platform",
    );
    expect(matched).toBe(false);
  });
  test("blocked when phase not in allowlist", () => {
    const matched = evaluateProjectionMatch(
      projection,
      { task_id: "t1", phase: "review", assigned_to: "agent-a" },
      "datacore-platform",
    );
    expect(matched).toBe(false);
  });
  test("ok when task has no phase and capability has phases (capability is permissive)", () => {
    // Mirrors Coordinator router semantics: missing task.phase is not a
    // block when capability.phases is non-null.
    const matched = evaluateProjectionMatch(
      projection,
      { task_id: "t1", assigned_to: "agent-a" },
      "datacore-platform",
    );
    expect(matched).toBe(true);
  });
  test("blocked when task_type does not match capability task_types", () => {
    const proj = makeProjection({
      capabilities: [
        {
          phases: null,
          profile_id: "datacore-platform-auto-workflow-coordinator-proof",
          projects: ["datacore-platform"],
          target_agent: "codex@azure-gpt-5.4",
          task_types: ["auto-workflow.coordinator-proof"],
        },
      ],
    });
    expect(
      evaluateProjectionMatch(
        proj,
        {
          assigned_to: "codex@azure-gpt-5.4",
          task_id: "t-proof",
          task_type: "auto-workflow.coordinator-proof",
        },
        "datacore-platform",
      ),
    ).toBe(true);
    expect(
      evaluateProjectionMatch(
        proj,
        {
          assigned_to: "codex@azure-gpt-5.4",
          task_id: "t-impl",
          task_type: "implementation",
        },
        "datacore-platform",
      ),
    ).toBe(false);
  });
  test("null projects acts as wildcard", () => {
    const wildProj = makeProjection({
      capabilities: [
        {
          phases: ["implementation"],
          profile_id: "wild",
          projects: null,
          target_agent: "agent-a",
          task_types: null,
        },
      ],
    });
    expect(
      evaluateProjectionMatch(
        wildProj,
        { task_id: "t1", phase: "implementation", assigned_to: "agent-a" },
        "anything",
      ),
    ).toBe(true);
  });
  test("first matching capability short-circuits", () => {
    const proj = makeProjection({
      capabilities: [
        { phases: ["impl"], profile_id: "p1", projects: ["datacore-platform"], target_agent: "a", task_types: null },
        { phases: ["impl"], profile_id: "p2", projects: ["datacore-platform"], target_agent: "a", task_types: null },
      ],
    });
    expect(
      evaluateProjectionMatch(proj, { task_id: "t", phase: "impl", assigned_to: "a" }, "datacore-platform"),
    ).toBe(true);
  });
});

describe("evaluateDispatchPreflight", () => {
  const baseTask = { task_id: "t1", phase: "implementation", assigned_to: "agent-a" };
  const nowMs = Date.parse("2026-05-05T12:00:30Z");

  test("status:ok includes projection_version, no reason/remediation", () => {
    const read: ProjectionReadResult = {
      path: "/x",
      projection: makeProjection(),
      unknownReason: undefined,
    };
    const pf = evaluateDispatchPreflight(baseTask, "datacore-platform", read, nowMs);
    expect(pf.status).toBe(PREFLIGHT_STATUS_OK);
    expect(pf.reason).toBeUndefined();
    expect(pf.remediation).toBeUndefined();
    expect(pf.projection_version).toBe("2026-05-05T12:00:00Z");
    expect(pf.checked_at).toBe("2026-05-05T12:00:30Z");
  });
  test("status:blocked includes structured reason + remediation", () => {
    const read: ProjectionReadResult = {
      path: "/x",
      projection: makeProjection(),
      unknownReason: undefined,
    };
    const pf = evaluateDispatchPreflight(
      { task_id: "t", phase: "implementation", assigned_to: "agent-z" },
      "datacore-platform",
      read,
      nowMs,
    );
    expect(pf.status).toBe(PREFLIGHT_STATUS_BLOCKED);
    expect(pf.reason).toBe(PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY);
    expect(pf.remediation).toBe(PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY);
  });
  test("status:unknown when projection is undefined; passes reason through", () => {
    const read: ProjectionReadResult = {
      path: "/x",
      projection: undefined,
      unknownReason: PREFLIGHT_UNKNOWN_REASON_MISSING,
    };
    const pf = evaluateDispatchPreflight(baseTask, "datacore-platform", read, nowMs);
    expect(pf.status).toBe(PREFLIGHT_STATUS_UNKNOWN);
    expect(pf.reason).toBe(PREFLIGHT_UNKNOWN_REASON_MISSING);
    expect(pf.projection_version).toBeUndefined();
    expect(pf.remediation).toBeUndefined();
  });
});

describe("buildTaskSection dispatch_preflight integration", () => {
  const profiles: readonly ExecutorProfile[] = [
    { executor_id: "p1", target_agent: "agent-a", projects: ["datacore-platform"], phases: ["implementation"] },
  ];

  test("attaches dispatch_preflight when projectionRead is provided (ok path)", () => {
    const briefing = {
      active_tasks_by_phase: {
        implementation: [{ task_id: "t1", phase: "implementation", assigned_to: "agent-a" }],
      },
    };
    const read: ProjectionReadResult = {
      path: "/x",
      projection: makeProjection(),
      unknownReason: undefined,
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform", read, Date.parse("2026-05-05T12:00:30Z"));
    expect(section.tasks[0].dispatch_preflight?.status).toBe(PREFLIGHT_STATUS_OK);
  });
  test("keeps unphased bucket tasks unphased for dispatch_preflight matching", () => {
    const briefing = {
      active_tasks_by_phase: {
        unphased: [{ task_id: "t1", assigned_to: "agent-a" }],
      },
    };
    const read: ProjectionReadResult = {
      path: "/x",
      projection: makeProjection(),
      unknownReason: undefined,
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform", read, Date.parse("2026-05-05T12:00:30Z"));
    expect(section.tasks[0].phase).toBeUndefined();
    expect(section.tasks[0].dispatch_preflight?.status).toBe(PREFLIGHT_STATUS_OK);
  });
  test("attaches dispatch_preflight=blocked and surfaces a section note", () => {
    const briefing = {
      active_tasks_by_phase: {
        implementation: [{ task_id: "t1", phase: "implementation", assigned_to: "agent-z" }],
      },
    };
    const read: ProjectionReadResult = {
      path: "/x",
      projection: makeProjection(),
      unknownReason: undefined,
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform", read, Date.parse("2026-05-05T12:00:30Z"));
    expect(section.tasks[0].dispatch_preflight?.status).toBe(PREFLIGHT_STATUS_BLOCKED);
    expect(section.notes.some((n) => n.includes("dispatch_preflight=blocked"))).toBe(true);
  });
  test("attaches dispatch_preflight=unknown and surfaces a reason note", () => {
    const briefing = {
      active_tasks_by_phase: {
        implementation: [{ task_id: "t1", phase: "implementation", assigned_to: "agent-a" }],
      },
    };
    const read: ProjectionReadResult = {
      path: "/x",
      projection: undefined,
      unknownReason: PREFLIGHT_UNKNOWN_REASON_MISSING,
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform", read, Date.now());
    expect(section.tasks[0].dispatch_preflight?.status).toBe(PREFLIGHT_STATUS_UNKNOWN);
    expect(
      section.notes.some((n) => n.includes("dispatch_preflight=unknown") && n.includes(PREFLIGHT_UNKNOWN_REASON_MISSING)),
    ).toBe(true);
  });
  test("omits dispatch_preflight when projectionRead is not provided (older bundles)", () => {
    const briefing = {
      active_tasks_by_phase: {
        implementation: [{ task_id: "t1", phase: "implementation", assigned_to: "agent-a" }],
      },
    };
    const section = buildTaskSection(briefing, profiles, "datacore-platform");
    expect(section.tasks[0].dispatch_preflight).toBeUndefined();
    expect(section.notes.some((n) => n.includes("dispatch_preflight"))).toBe(false);
  });
});
