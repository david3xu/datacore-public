// GET /api/v1/events has no offset -- passing one is silently ignored -- and its
// `count` field is the size of the page returned, not the total. Both facts were
// measured against a live Runtime, and both are easy to get wrong: reading count
// as a total is a mistake already made twice against this API. Paging therefore
// walks backwards by timestamp, and must terminate even if the server ignores
// `until` entirely.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  WORKER_RUN_METADATA_TYPE,
  WORKER_RUN_METADATA_VERSION,
  type WorkerRunMetadataV1,
} from "@datacore/platform-contracts";
import {
  buildAgentTraceBundle,
} from "../src/agent-trace-bundle/index.ts";
import { main as runAgentTraceBundleCli } from "../src/agent-trace-bundle/main.ts";
import {
  agentEventView,
  effectiveEventView,
  taskIdFromContext,
} from "../src/agent-trace-bundle/event-normalization.ts";
import { indexTaskEvents } from "../src/agent-trace-bundle/event-index.ts";
import { summariseTasks } from "../src/agent-trace-bundle/task-summary.ts";
import { fetchAllEvents } from "../src/agent-trace-bundle/fetch-events.ts";
import { indexRunLogsByTask, readRunLog } from "../src/agent-trace-bundle/run-logs.ts";
import { collapseRepeats, runtimeSeconds, truncated } from "../src/agent-trace-bundle/render.ts";

function event(id: string, timestamp: string, extra: Record<string, unknown> = {}) {
  return { content: "c", event_id: id, source: "claude-worker@haiku", timestamp, type: "task_update", ...extra };
}

function pagedFetch(pages: readonly (readonly ReturnType<typeof event>[])[]) {
  let call = 0;
  return (async () => {
    const body = pages[Math.min(call, pages.length - 1)] ?? [];
    call += 1;
    return new Response(JSON.stringify({ count: body.length, events: body, project: "p" }), { status: 200 });
  }) as unknown as typeof fetch;
}

const base = { fetchImpl: undefined as unknown as typeof fetch, project: "p", runtimeToken: "t", runtimeUrl: "http://127.0.0.1:1" };

function runMetadata(overrides: Partial<WorkerRunMetadataV1> = {}): WorkerRunMetadataV1 {
  return {
    agent_id: "claude-worker@haiku",
    project: "p",
    schema_version: WORKER_RUN_METADATA_VERSION,
    started_at: "2026-08-28T01:00:00.000Z",
    task_id: "T-1",
    type: WORKER_RUN_METADATA_TYPE,
    worker_session_id: "ws-1",
    ...overrides,
  };
}

function writeRunLog(
  directory: string,
  name: string,
  metadata: WorkerRunMetadataV1 | undefined,
  body = "transcript body\n",
): string {
  const path = join(directory, name);
  writeFileSync(path, `${metadata ? `${JSON.stringify(metadata)}\n` : ""}${body}`, "utf8");
  return path;
}

describe("agent-trace bundle", () => {
  test("does not use the legacy shared key as an exporter token", async () => {
    const previousBearerToken = process.env.DATACORE_RUNTIME_BEARER_TOKEN;
    const previousApiKey = process.env.DATACORE_HTTP_API_KEY;
    const previousConsoleError = console.error;
    const errors: string[] = [];
    delete process.env.DATACORE_RUNTIME_BEARER_TOKEN;
    process.env.DATACORE_HTTP_API_KEY = "legacy-shared-test-key";
    console.error = (message: unknown) => errors.push(String(message));

    try {
      expect(await runAgentTraceBundleCli([])).toBe(2);
      expect(errors.join("\n")).toContain("DATACORE_RUNTIME_BEARER_TOKEN");
    } finally {
      console.error = previousConsoleError;
      if (previousBearerToken === undefined) delete process.env.DATACORE_RUNTIME_BEARER_TOKEN;
      else process.env.DATACORE_RUNTIME_BEARER_TOKEN = previousBearerToken;
      if (previousApiKey === undefined) delete process.env.DATACORE_HTTP_API_KEY;
      else process.env.DATACORE_HTTP_API_KEY = previousApiKey;
    }
  });

  test("pages backwards past the 100-row cap and de-duplicates", async () => {
    const events = await fetchAllEvents({
      ...base,
      fetchImpl: pagedFetch([
        [event("b", "2026-08-28T02:00:00Z"), event("a", "2026-08-28T01:00:00Z")],
        [event("a", "2026-08-28T01:00:00Z"), event("z", "2026-08-27T00:00:00Z")],
        [],
      ]),
    });
    expect(events.map((e) => e.event_id)).toEqual(["b", "a", "z"]);
  });

  test("terminates when the server ignores `until` and keeps returning one page", async () => {
    // Without the added-nothing check this loops until the page cap. A hang here
    // would be indistinguishable from a slow export.
    const same = [event("only", "2026-08-28T02:00:00Z")];
    const events = await fetchAllEvents({ ...base, fetchImpl: pagedFetch([same, same, same]) });
    expect(events.map((e) => e.event_id)).toEqual(["only"]);
  });

  test("fails loud rather than writing a partial bundle when Runtime errors", async () => {
    const failing = (async () => new Response("nope", { status: 503 })) as unknown as typeof fetch;
    await expect(fetchAllEvents({ ...base, fetchImpl: failing })).rejects.toThrow("503");
  });

  test("reads the task id from both the task and coordination shapes", () => {
    expect(taskIdFromContext({ task_id: "T-1" })).toBe("T-1");
    expect(taskIdFromContext({ work_id: "T-2" })).toBe("T-2");
    expect(taskIdFromContext({})).toBeUndefined();
  });

  test("normalizes reviewed-task keys and ignores blank review targets", () => {
    const separateReview = event("review-1", "t1", {
      type: "task_review_verdict",
      context: { task_id: "T-review", review_for: " T-impl " },
    });
    const selfReview = event("review-2", "t2", {
      type: "task_review_verdict",
      context: { task_id: "T-impl", review_for: "  T-impl " },
    });
    const blankTarget = event("review-3", "t3", {
      type: "task_review_verdict",
      context: { task_id: "T-other", review_for: " \t " },
    });

    const index = indexTaskEvents([separateReview, selfReview, blankTarget]);

    expect([...index.reviewVerdictsByReviewedTask.keys()]).toEqual(["T-impl"]);
    expect(index.reviewVerdictsByReviewedTask.get("T-impl")?.map(({ event_id }) => event_id))
      .toEqual(["review-1", "review-2"]);
    expect([...index.relatedReviewsByTaskId.keys()]).toEqual(["T-impl"]);
    expect(index.relatedReviewsByTaskId.get("T-impl")?.map(({ event_id }) => event_id))
      .toEqual(["review-1"]);
  });

  test("interprets preserved migration metadata without rewriting the raw event", () => {
    const migrated = event("m1", "2026-08-29T00:00:00Z", {
      source: "codex-review@gpt-6-sol",
      type: "note",
      context: {
        metadata: {
          migration_note: "stored as note",
          original_context: JSON.stringify({
            review_verdict: "approved",
            review_for: "T-impl",
            target_agent: "codex-review@gpt-6-sol",
            task_id: "T-migrated",
          }),
          original_event_id: "old-1",
          original_timestamp: "2026-08-28T01:00:00Z",
          original_type: "task_review_verdict",
        },
      },
    });

    expect(migrated.type).toBe("note");
    expect(effectiveEventView(migrated).type).toBe("task_review_verdict");
    expect(effectiveEventView(migrated).context?.review_verdict).toBe("approved");
    expect(taskIdFromContext(effectiveEventView(migrated).context)).toBe("T-migrated");
    expect(summariseTasks([migrated])[0]?.review_verdict).toBe("approved");
    expect((summariseTasks([migrated])[0]?.timeline as Array<Record<string, unknown>>)[0])
      .toMatchObject({ stored_type: "note", type: "task_review_verdict" });

    const implementation = event("impl", "2026-08-28T00:00:00Z", {
      context: { task_id: "T-impl" },
      type: "task_complete",
    });
    const implementationSummary = summariseTasks([implementation, migrated])
      .find((task) => task.task_id === "T-impl");
    expect(implementationSummary?.review_verdict).toBe("approved");
    expect(implementationSummary?.review_task_ids).toEqual(["T-migrated"]);
  });

  test("makes truncated migrated task context an explicit evidence gap", async () => {
    const out = mkdtempSync(join(tmpdir(), "trace-migration-gap-"));
    try {
      const truncated = event("m-gap", "2026-08-29T00:00:00Z", {
        source: "codex-review@gpt-6-sol",
        type: "note",
        context: { metadata: {
          migration_note: "stored as note",
          original_context: '{"task_id":"T-cut-off',
          original_event_id: "old-gap",
          original_timestamp: "2026-08-28T01:00:00Z",
          original_type: "task_review_verdict",
        } },
      });
      const result = await buildAgentTraceBundle({
        fetchImpl: pagedFetch([[truncated], []]),
        outDir: out,
        project: "p",
        runsDir: join(out, "missing-runs"),
        runtimeToken: "t",
        runtimeUrl: "http://127.0.0.1:1",
      });
      expect(result.unassignedWorkflowEventCount).toBe(1);
      expect(readFileSync(join(out, "MIGRATION-GAPS.md"), "utf8"))
        .toContain("task linkage may have been truncated");
      expect(readFileSync(join(out, "runtime-events.jsonl"), "utf8"))
        .toContain("T-cut-off");
    } finally {
      rmSync(out, { force: true, recursive: true });
    }
  });

  test("summarises each task with its agents, verdict and ordered timeline", () => {
    const tasks = summariseTasks([
      event("2", "2026-08-28T01:00:05Z", { source: "codex-review@gpt-6-sol", type: "task_review_verdict", context: { review_verdict: "rework_requested", task_id: "T-1" } }),
      event("1", "2026-08-28T01:00:00Z", { context: { task_id: "T-1" } }),
    ]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.review_verdict).toBe("rework_requested");
    expect(tasks[0]?.agents).toEqual(["claude-worker@haiku", "codex-review@gpt-6-sol"]);
    expect((tasks[0]?.timeline as { type: string }[]).map((s) => s.type))
      .toEqual(["task_update", "task_review_verdict"]);
  });

  test("writes a bundle even when no run logs exist", async () => {
    const out = mkdtempSync(join(tmpdir(), "trace-bundle-"));
    try {
      const result = await buildAgentTraceBundle({
        fetchImpl: pagedFetch([[event("a", "2026-08-28T01:00:00Z", { context: { task_id: "T-1" } })], []]),
        outDir: out,
        project: "p",
        runsDir: join(out, "does-not-exist"),
        runtimeToken: "t",
        runtimeUrl: "http://127.0.0.1:1",
      });
      expect(result.eventCount).toBe(1);
      expect(result.runLogCount).toBe(0);
      expect(readFileSync(join(out, "runtime-events.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
      const manifest = readFileSync(join(out, "manifest.json"), "utf8");
      expect(JSON.parse(manifest).tasks).toHaveLength(1);
      expect(manifest).toBe(`${JSON.stringify(JSON.parse(manifest), null, 2)}\n`);
      expect(readdirSync(join(out, "agent-run-logs"))).toEqual([]);
    } finally {
      rmSync(out, { force: true, recursive: true });
    }
  });
});

describe("per-agent attribution uses the dispatch target, not the recorder", () => {
  test("credits a dispatch event to the agent it was dispatched to", () => {
    // Grouping on `source` credited 17 of 29 dispatch events to
    // host-worker-bridge and undercounted the workers -- a per-agent split that
    // reads plausibly and is fiction. The dispatch target is in
    // context.target_agent; on those events `source` is the infrastructure that
    // recorded them.
    const dispatched = {
      content: "c", event_id: "e1", source: "host-worker-bridge",
      timestamp: "2026-08-28T01:00:00Z", type: "coordination_dispatched",
      context: { target_agent: "claude-worker@haiku", task_id: "t-1" },
    };
    expect(agentEventView(dispatched).agent).toBe("claude-worker@haiku");
  });

  test("credits a worker's own event to the worker", () => {
    const completed = {
      content: "c", event_id: "e2", source: "claude-worker@haiku",
      timestamp: "2026-08-28T01:05:00Z", type: "task_complete",
      context: { task_id: "t-1" },
    };
    expect(agentEventView(completed).agent).toBe("claude-worker@haiku");
  });

  test("attributes infrastructure talking about itself to nobody", () => {
    const claimed = {
      content: "c", event_id: "e3", source: "coordinator-main",
      timestamp: "2026-08-28T01:00:00Z", type: "coordination_claimed",
      context: { task_id: "t-1" },
    };
    expect(agentEventView(claimed).agent).toBeUndefined();
  });

  test("the task summary lists only real agents", () => {
    const tasks = summariseTasks([
      { content: "c", event_id: "e1", source: "coordinator-main", timestamp: "2026-08-28T01:00:00Z", type: "coordination_claimed", context: { task_id: "t-1" } },
      { content: "c", event_id: "e2", source: "host-worker-bridge", timestamp: "2026-08-28T01:00:01Z", type: "coordination_dispatched", context: { target_agent: "claude-worker@haiku", task_id: "t-1" } },
      { content: "c", event_id: "e3", source: "claude-worker@haiku", timestamp: "2026-08-28T01:05:00Z", type: "task_complete", context: { task_id: "t-1" } },
    ] as never);
    expect(tasks[0]?.agents).toEqual(["claude-worker@haiku"]);
  });
});

describe("repeated tool calls collapse without losing the signal", () => {
  test("collapses a run of identical calls to one line with a count", () => {
    // One real run made thirteen identical ToolSearch calls while retrying a
    // rejected write. Dumping thirteen lines buries the calls that matter; the
    // count keeps the fact that it looped.
    const calls = [
      { name: "ToolSearch", input: '{"q":"a"}' },
      { name: "ToolSearch", input: '{"q":"a"}' },
      { name: "ToolSearch", input: '{"q":"a"}' },
      { name: "Bash", input: '{"cmd":"ls"}' },
    ];
    const lines = collapseRepeats(calls);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("_(x3)_");
    expect(lines[1]).toContain("Bash");
    expect(lines[1]).not.toContain("_(x");
  });

  test("does not merge calls that only look similar", () => {
    const lines = collapseRepeats([
      { name: "Bash", input: '{"cmd":"ls"}' },
      { name: "Bash", input: '{"cmd":"pwd"}' },
    ]);
    expect(lines).toHaveLength(2);
  });

  test("does not hide changing tool responses behind one repeat count", () => {
    const lines = collapseRepeats([
      { name: "Poll", input: '{"id":"1"}', result: "pending" },
      { name: "Poll", input: '{"id":"1"}', result: "complete" },
    ]);
    expect(lines.filter((line) => line.startsWith("- `Poll`"))).toHaveLength(2);
    expect(lines.join("\n")).toContain("pending");
    expect(lines.join("\n")).toContain("complete");
  });

  test("leaves a single call alone", () => {
    expect(collapseRepeats([{ name: "Write" }])).toEqual(["- `Write`"]);
  });
});

describe("the run-log join must not pull in unrelated sessions", () => {
  test("joins only exact embedded project and task metadata", () => {
    const exact = { file: "exact.log", metadata: { project: "p", task_id: "T-1" } };
    const otherTask = { file: "other-task.log", metadata: { project: "p", task_id: "T-2" } };
    const otherProject = { file: "other-project.log", metadata: { project: "client-secret", task_id: "T-1" } };
    const legacy = { file: "legacy.log" };

    const indexed = indexRunLogsByTask([{ task_id: "T-1" }], [exact, otherTask, otherProject, legacy], "p");
    expect(indexed.get("T-1")).toEqual([exact]);
  });

});

describe("stream-json tool results use protocol ids", () => {
  test("matches out-of-order results to their tool_use_id", () => {
    const root = mkdtempSync(join(tmpdir(), "trace-tool-results-"));
    try {
      const path = join(root, "claude-worker_haiku-20260828010000-abc123.log");
      const lines = [
        runMetadata(),
        {
          type: "assistant",
          message: { content: [
            { type: "tool_use", id: "tool-a", name: "Read", input: { path: "a" } },
            { type: "tool_use", id: "tool-b", name: "Read", input: { path: "b" } },
          ] },
        },
        {
          type: "user",
          message: { content: [
            { type: "tool_result", tool_use_id: "tool-b", content: "result-b" },
            { type: "tool_result", tool_use_id: "tool-a", content: "result-a" },
          ] },
        },
      ];
      writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");

      const parsed = readRunLog(path);
      expect(parsed?.metadataStatus).toBe("verified");
      expect(parsed?.toolCalls.map((call) => [call.toolUseId, call.result])).toEqual([
        ["tool-a", "result-a"],
        ["tool-b", "result-b"],
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

describe("runtime is measured from when work happened", () => {
  test("uses original_timestamp on migrated events instead of the replay time", () => {
    // A migrated event carries the time of its replay. Reading that collapses
    // every task to 0s -- a wrong number presented as a measurement.
    const replayed = (originalIso: string) => ({
      content: "c", event_id: originalIso, source: "claude-worker@haiku",
      timestamp: "2026-08-29T06:50:00Z",
      type: "task_update",
      context: { metadata: { original_timestamp: originalIso }, task_id: "t-1" },
    });
    const seconds = runtimeSeconds([
      replayed("2026-08-28T10:05:00Z"),
      replayed("2026-08-28T10:20:00Z"),
    ] as never);
    expect(seconds).toBe(900);
  });

  test("falls back to the stored timestamp when nothing was migrated", () => {
    const at = (iso: string) => ({
      content: "c", event_id: iso, source: "claude-worker@haiku",
      timestamp: iso, type: "task_update", context: { task_id: "t-1" },
    });
    expect(runtimeSeconds([at("2026-08-28T10:00:00Z"), at("2026-08-28T10:01:00Z")] as never)).toBe(60);
  });
});

describe("truncation is always visible", () => {
  test("marks a cut so an abbreviation never reads as an absence", () => {
    const out = truncated("x".repeat(50), 10);
    expect(out).toContain("truncated at 10 characters");
    expect(out.startsWith("x".repeat(10))).toBe(true);
  });

  test("leaves short text untouched", () => {
    expect(truncated("short", 100)).toBe("short");
  });
});

describe("raw sessions are selected and claimed by exact metadata", () => {
  async function bundleWith(logs: readonly {
    readonly metadata?: WorkerRunMetadataV1;
    readonly name: string;
  }[], staleOutput = false) {
    const out = mkdtempSync(join(tmpdir(), "trace-raw-"));
    const runs = mkdtempSync(join(tmpdir(), "trace-runs-"));
    for (const log of logs) writeRunLog(runs, log.name, log.metadata);
    if (staleOutput) {
      mkdirSync(join(out, "agent-run-logs"), { recursive: true });
      mkdirSync(join(out, "trajectories"), { recursive: true });
      writeFileSync(join(out, "agent-run-logs", "stale-client.log"), "private\n", "utf8");
      writeFileSync(join(out, "trajectories", "stale-task.md"), "stale\n", "utf8");
    }
    const result = await buildAgentTraceBundle({
      fetchImpl: pagedFetch([[event("a", "2026-08-28T01:00:00Z", { context: { task_id: "T-1" } })], []]),
      outDir: out, project: "p", runsDir: runs, runtimeToken: "t", runtimeUrl: "http://127.0.0.1:1",
    });
    return { out, raw: readFileSync(join(out, "RAW-SESSIONS.md"), "utf8"), result, cleanup: () => {
      rmSync(out, { force: true, recursive: true });
      rmSync(runs, { force: true, recursive: true });
    } };
  }

  test("claims a project-and-task exact session regardless of filename time", async () => {
    const name = "claude-worker_haiku-20260615120000-abc123.log";
    const { raw, cleanup } = await bundleWith([{ metadata: runMetadata(), name }]);
    try {
      const row = raw.split("\n").find((line) => line.includes(name));
      expect(row).toBeDefined();
      expect(row).not.toContain("**no**");
    } finally { cleanup(); }
  });

  test("ships project-exact lost-outcome work but marks its missing event task", async () => {
    const name = "claude-worker_haiku-20260828010000-def456.log";
    const { raw, cleanup } = await bundleWith([{
      metadata: runMetadata({ task_id: "T-no-outcome", worker_session_id: "ws-2" }),
      name,
    }]);
    try {
      const row = raw.split("\n").find((line) => line.includes(name));
      expect(row).toBeDefined();
      expect(row).toContain("**no**");
    } finally { cleanup(); }
  });

  test("does not copy legacy or other-project logs and removes stale output", async () => {
    const included = "claude-worker_haiku-20260828010000-good01.log";
    const legacy = "claude-worker_haiku-20260828010000-old001.log";
    const other = "claude-worker_haiku-20260828010000-other1.log";
    const { out, raw, result, cleanup } = await bundleWith([
      { metadata: runMetadata(), name: included },
      { name: legacy },
      { metadata: runMetadata({ project: "unrelated-client", worker_session_id: "ws-other" }), name: other },
    ], true);
    try {
      expect(result.discoveredRunLogCount).toBe(3);
      expect(result.runLogCount).toBe(1);
      expect(result.excludedRunLogCount).toBe(2);
      expect(readdirSync(join(out, "agent-run-logs"))).toEqual([included]);
      expect(existsSync(join(out, "agent-run-logs", "stale-client.log"))).toBe(false);
      expect(existsSync(join(out, "trajectories", "stale-task.md"))).toBe(false);
      expect(raw).toContain("2 excluded");
      expect(raw).not.toContain(legacy);
      expect(raw).not.toContain(other);
      const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
      expect(manifest.run_log_selection.exclusion_reasons).toMatchObject({
        missing_metadata: 1,
        other_project: 1,
      });
    } finally { cleanup(); }
  });
});

describe("a malformed event timestamp must not abort the whole export", () => {
  // `occurredAt` returns undefined PRECISELY when Date.parse(timestamp) is not
  // finite, so the fallback `occurredAt(v) ?? Date.parse(v.timestamp)` is NaN in
  // exactly the case it fires -- and `new Date(NaN).toISOString()` throws
  // RangeError. One unparseable timestamp on one verdict therefore took down the
  // entire bundle, losing every other task's evidence with it. Rendering must
  // degrade to the stored string, the way the manifest already does.
  test("renders a review verdict whose timestamp cannot be parsed", async () => {
    const out = mkdtempSync(join(tmpdir(), "trace-badts-"));
    try {
      const result = await buildAgentTraceBundle({
        fetchImpl: pagedFetch([[
          event("a", "2026-08-28T01:00:00Z", { context: { task_id: "T-1" } }),
          event("v", "not-a-real-timestamp", {
            source: "codex-review@gpt-6-sol",
            type: "task_review_verdict",
            context: { review_verdict: "approved", task_id: "T-1" },
          }),
        ], []]),
        outDir: out, project: "p", runsDir: join(out, "none"), runtimeToken: "t",
        runtimeUrl: "http://127.0.0.1:1",
      });
      expect(result.eventCount).toBe(2);
      const trajectory = readFileSync(join(out, "trajectories", "T-1.md"), "utf8");
      // The unparseable value is surfaced as stored, not silently dropped.
      expect(trajectory).toContain("approved");
      expect(trajectory).toContain("not-a-real-timestamp");
    } finally {
      rmSync(out, { force: true, recursive: true });
    }
  });
});

describe("exclusion accounting distinguishes the reasons it refused a log", () => {
  // The counts are the only visible trace of what was NOT shipped. Collapsing
  // "malformed" into "missing" would hide a bridge writing broken metadata --
  // it would read as a legacy log and nobody would investigate.
  async function bundleWith(write: (runs: string) => void) {
    const out = mkdtempSync(join(tmpdir(), "trace-excl-"));
    const runs = mkdtempSync(join(tmpdir(), "trace-excl-runs-"));
    write(runs);
    const result = await buildAgentTraceBundle({
      fetchImpl: pagedFetch([[event("a", "2026-08-28T01:00:00Z", { context: { task_id: "T-1" } })], []]),
      outDir: out, project: "p", runsDir: runs, runtimeToken: "t", runtimeUrl: "http://127.0.0.1:1",
    });
    const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
    const cleanup = () => {
      rmSync(out, { force: true, recursive: true });
      rmSync(runs, { force: true, recursive: true });
    };
    return { manifest, out, result, cleanup };
  }

  test("a malformed first line counts as invalid, not missing", async () => {
    const { manifest, cleanup } = await bundleWith((runs) => {
      writeFileSync(join(runs, "claude-worker_haiku-20260828010000-ws1.log"),
        '{"type":"worker_run_metadata","schema_version":1,"project":""}\nbody\n', "utf8");
    });
    try {
      expect(manifest.run_log_selection.exclusion_reasons.invalid_metadata).toBe(1);
      expect(manifest.run_log_selection.exclusion_reasons.missing_metadata).toBe(0);
      expect(manifest.run_log_selection.shipped).toBe(0);
    } finally { cleanup(); }
  });

  test("a legacy log with no metadata counts as missing, not invalid", async () => {
    const { manifest, cleanup } = await bundleWith((runs) => {
      writeRunLog(runs, "claude-worker_haiku-20260828010000.log", undefined);
    });
    try {
      expect(manifest.run_log_selection.exclusion_reasons.missing_metadata).toBe(1);
      expect(manifest.run_log_selection.exclusion_reasons.invalid_metadata).toBe(0);
    } finally { cleanup(); }
  });

  test("a metadata line cannot be impersonated by a later output line", async () => {
    // Only the first non-empty line is trusted. A worker that prints a
    // metadata-shaped object to stdout must not be able to reattribute its own
    // session to another project.
    const { manifest, cleanup } = await bundleWith((runs) => {
      writeFileSync(join(runs, "claude-worker_haiku-20260828010000-ws2.log"),
        `transcript first\n${JSON.stringify(runMetadata())}\n`, "utf8");
    });
    try {
      expect(manifest.run_log_selection.shipped).toBe(0);
      expect(manifest.run_log_selection.exclusion_reasons.missing_metadata).toBe(1);
    } finally { cleanup(); }
  });

  test("a Codex transcript with valid metadata is shipped but still reports parsed=false", async () => {
    const { manifest, out, cleanup } = await bundleWith((runs) => {
      writeRunLog(runs, "codex-worker_gpt-5.6-sol-20260828010000-ws3.log",
        runMetadata({ agent_id: "codex-worker@gpt-6-sol" }), "plain codex transcript, not JSON lines\n");
    });
    try {
      expect(manifest.run_log_selection.shipped).toBe(1);
      // Transcript, not stream-json: the raw index must say so rather than imply
      // structured tool calls were read.
      expect(readFileSync(join(out, "RAW-SESSIONS.md"), "utf8")).toContain("transcript");
    } finally { cleanup(); }
  });

  test("MIGRATION-GAPS.md always exists, and zero gaps is the healthy case", async () => {
    const { out, cleanup } = await bundleWith(() => {});
    try {
      expect(existsSync(join(out, "MIGRATION-GAPS.md"))).toBe(true);
    } finally { cleanup(); }
  });
});
