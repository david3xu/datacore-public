// Unit tests for P0-2 (product-readiness 2026-06-09) — the worker
// registry that lets the orchestrator's handoff trigger find and
// SIGTERM a specific worker process by its session id.
//
// Coverage:
//   - generateWorkerSessionId: format, injectable now/rand for
//     deterministic tests
//   - register/unregister/get round-trip
//   - signalWorkerForHandoff: SIGTERM dispatch + missing-worker case
//     + stale-PID cleanup
//   - registry isolation between tests via unregisterWorker

import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseWorkerRunMetadata } from "@datacore/platform-contracts";

import {
  generateWorkerSessionId,
  getAllWorkers,
  getWorker,
  registerWorker,
  signalWorkerForHandoff,
  unregisterWorker,
  workerRunLogFileName,
  type WorkerRegistryEntry,
} from "../src/workers/registry";
import { workerRunMetadata } from "../src/workers/launch";

afterEach(() => {
  // Registry is module-level — each test must clean up after itself
  // so cross-test pollution doesn't leak.
  for (const { workerSessionId } of getAllWorkers()) unregisterWorker(workerSessionId);
});

function sampleEntry(overrides: Partial<WorkerRegistryEntry> = {}): WorkerRegistryEntry {
  return {
    workerSessionId: "ws-test-1",
    pid: 99999,
    agentId: "codex@azure-gpt-5.4",
    taskId: "task-1",
    project: "datacore-platform",
    spawnedAt: new Date("2026-06-09T10:00:00.000Z"),
    ...overrides,
  };
}

describe("generateWorkerSessionId (P0-2)", () => {
  test("format: ws-<safeAgent>-<timestamp>-<rand>", () => {
    const id = generateWorkerSessionId(
      "codex@azure-gpt-5.4",
      new Date("2026-06-09T10:30:45.123Z"),
      () => "abc123",
    );
    expect(id).toBe("ws-codex_azure-gpt-5.4-20260609103045-abc123");
  });

  test("escapes @ and / in agent id (filesystem-safe)", () => {
    const id = generateWorkerSessionId(
      "claude@some/path",
      new Date("2026-06-09T00:00:00.000Z"),
      () => "deadbe",
    );
    expect(id).toBe("ws-claude_some_path-20260609000000-deadbe");
  });

  test("two calls in the same millisecond differ via random suffix", () => {
    let i = 0;
    const rand = (): string => `rand${i++}`;
    const now = new Date("2026-06-09T10:00:00.000Z");
    const a = generateWorkerSessionId("codex@x", now, rand);
    const b = generateWorkerSessionId("codex@x", now, rand);
    expect(a).not.toBe(b);
  });

  test("default rand returns 6 hex chars (uniqueness budget)", () => {
    const id = generateWorkerSessionId("codex@x");
    // Pattern: ws-codex_x-<14digits>-<6hex>
    expect(id).toMatch(/^ws-codex_x-\d{14}-[0-9a-f]{6}$/);
  });
});

describe("worker run evidence identity", () => {
  const startedAt = new Date("2026-08-29T01:02:03.456Z");

  test("same-agent launches in the same second get different log files", () => {
    expect(workerRunLogFileName("claude-worker@haiku", "ws-a-abc123", startedAt))
      .toBe("claude-worker_haiku-20260829010203-abc123.log");
    expect(workerRunLogFileName("claude-worker@haiku", "ws-a-def456", startedAt))
      .not.toBe(workerRunLogFileName("claude-worker@haiku", "ws-a-abc123", startedAt));
  });

  test("what the writer emits is what the reader accepts", () => {
    // Writer and parser previously agreed only by TypeScript shape -- they share
    // the constants, not the validation. A constraint added to the parser would
    // silently start rejecting real dispatches, and the symptom would be logs
    // disappearing from their own evidence bundle rather than an error. Assert
    // the round trip so the two cannot drift apart.
    const written = workerRunMetadata({
      agent_id: "codex-worker@gpt-6-sol",
      attempt: 3,
      executor_id: "codex-worker-sol",
      lease_id: "lease-9",
      project: "micro1-frontier-2026",
      summary: "work",
      task_id: "submission-build-2",
    }, "ws-round-trip", startedAt);
    expect(parseWorkerRunMetadata(JSON.parse(JSON.stringify(written)))).toEqual(written);
  });

  test("refuses to write metadata it knows the reader will reject", () => {
    // An empty session id type-checks. Left unguarded it produced a record the
    // parser rejects, so the run vanished from its own bundle as
    // "invalid_metadata" instead of failing where the cause is visible.
    expect(() => workerRunMetadata({
      agent_id: "claude-worker@haiku",
      project: "micro1-frontier-2026",
      summary: "work",
      task_id: "T-1",
    }, "   ", startedAt)).toThrow("worker_session_id is required");
  });

  test("metadata binds the log to the exact dispatch before worker output", () => {
    expect(workerRunMetadata({
      agent_id: "claude-worker@haiku",
      attempt: 2,
      executor_id: "claude-worker-haiku",
      lease_id: "lease-1",
      project: "micro1-frontier-2026",
      summary: "work",
      task_id: "submission-build-1",
    }, "ws-1", startedAt)).toEqual({
      agent_id: "claude-worker@haiku",
      attempt: 2,
      executor_id: "claude-worker-haiku",
      lease_id: "lease-1",
      project: "micro1-frontier-2026",
      schema_version: 1,
      started_at: "2026-08-29T01:02:03.456Z",
      task_id: "submission-build-1",
      type: "worker_run_metadata",
      worker_session_id: "ws-1",
    });
  });
});

describe("register/unregister/get (P0-2 — worker registry round-trip)", () => {
  test("registered worker is retrievable by session id", () => {
    const entry = sampleEntry({ workerSessionId: "ws-a" });
    registerWorker(entry);
    const fetched = getWorker("ws-a");
    expect(fetched).toEqual(entry);
  });

  test("unknown session id returns undefined", () => {
    expect(getWorker("ws-nope")).toBeUndefined();
  });

  test("unregister removes the entry", () => {
    registerWorker(sampleEntry({ workerSessionId: "ws-rm" }));
    expect(getWorker("ws-rm")).toBeDefined();
    unregisterWorker("ws-rm");
    expect(getWorker("ws-rm")).toBeUndefined();
  });

  test("re-registering the same session id overwrites the prior entry", () => {
    registerWorker(sampleEntry({ workerSessionId: "ws-dup", pid: 1111 }));
    registerWorker(sampleEntry({ workerSessionId: "ws-dup", pid: 2222 }));
    expect(getWorker("ws-dup")?.pid).toBe(2222);
  });

  test("getAllWorkers returns all currently registered entries", () => {
    registerWorker(sampleEntry({ workerSessionId: "ws-1", pid: 1 }));
    registerWorker(sampleEntry({ workerSessionId: "ws-2", pid: 2 }));
    registerWorker(sampleEntry({ workerSessionId: "ws-3", pid: 3 }));
    const all = getAllWorkers();
    expect(all).toHaveLength(3);
    expect(all.map((w) => w.workerSessionId).sort()).toEqual(["ws-1", "ws-2", "ws-3"]);
  });

});

describe("signalWorkerForHandoff (P0-2 — SIGTERM dispatch)", () => {
  test("returns false when worker is not registered", () => {
    expect(signalWorkerForHandoff("ws-ghost")).toBe(false);
  });

  test("sends SIGTERM to the registered PID and returns true", async () => {
    // Spawn a real, harmless child that will sit waiting for SIGTERM
    const child = spawn("sleep", ["10"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 50)); // let it spawn
    expect(child.pid).toBeGreaterThan(0);

    let exitedSignal: NodeJS.Signals | null = null;
    const exited = new Promise<void>((resolve) => {
      child.once("exit", (_code, signal) => {
        exitedSignal = signal;
        resolve();
      });
    });

    registerWorker({
      workerSessionId: "ws-sig",
      pid: child.pid!,
      agentId: "test@sleep",
      taskId: "task-sig",
      project: "test",
      spawnedAt: new Date(),
    });

    const result = signalWorkerForHandoff("ws-sig");
    expect(result).toBe(true);

    // Wait for the child to actually exit from the signal
    await exited;
    // Assigned in the exit callback; TypeScript narrows it to null without this.
    expect(exitedSignal as NodeJS.Signals | null).toBe("SIGTERM");
  });

  test("returns false and prunes stale entry when PID has already exited", async () => {
    // Spawn + kill a child to get a guaranteed-dead PID
    const child = spawn("sleep", ["10"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 50));
    const deadPid = child.pid!;
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGKILL");
    await exited;

    // Now register the dead pid
    registerWorker({
      workerSessionId: "ws-stale",
      pid: deadPid,
      agentId: "test@dead",
      taskId: "task-stale",
      project: "test",
      spawnedAt: new Date(),
    });
    expect(getWorker("ws-stale")).toBeDefined();

    // SIGTERM should fail (ESRCH from process.kill) and the registry
    // should be pruned defensively.
    const result = signalWorkerForHandoff("ws-stale");
    expect(result).toBe(false);
    expect(getWorker("ws-stale")).toBeUndefined();
  });
});


// ───────────────────────────────────────────────────────────────────
// P0-3 (added 2026-06-09) — redispatchWithHandoff
// ───────────────────────────────────────────────────────────────────

import { redispatchWithHandoff } from "../src/workers/handoff";

describe("redispatchWithHandoff (P0-3 — successor dispatch)", () => {
  test("returns null when worker is not in registry", () => {
    expect(redispatchWithHandoff("ws-ghost", "/tmp/handoff.json")).toBeNull();
  });

  test("returns null when registry entry has no originalPayload", () => {
    registerWorker({
      workerSessionId: "ws-no-payload",
      pid: 99999,
      agentId: "test@a",
      taskId: "t",
      project: "p",
      spawnedAt: new Date(),
      // originalPayload omitted — synthetic registration
    });
    expect(redispatchWithHandoff("ws-no-payload", "/tmp/handoff.json")).toBeNull();
  });

  test("sets DATACORE_HANDOFF_SOURCE only for the duration of launchWorker", () => {
    // The helper must save+restore process.env.DATACORE_HANDOFF_SOURCE
    // so that unrelated spawns after the call don't accidentally
    // pick up the handoff source. We exercise this by stubbing a
    // synthetic payload that throws on launch — the env should be
    // restored even when launchWorker errors.
    registerWorker({
      workerSessionId: "ws-restore",
      pid: 99999,
      agentId: "broken@nonexistent",
      taskId: "t",
      project: "p",
      spawnedAt: new Date(),
      originalPayload: {
        agent_id: "broken@nonexistent",
        // Missing required fields — buildDispatchCommand will throw
      } as never,
    });
    const prior = process.env.DATACORE_HANDOFF_SOURCE;
    expect(() => redispatchWithHandoff("ws-restore", "/tmp/x.json")).toThrow();
    // Either undefined or whatever prior was — the helper restored it
    expect(process.env.DATACORE_HANDOFF_SOURCE).toBe(prior);
  });

  test("P1-4: lineage record is NOT written when launchWorker throws (order-of-operations)", () => {
    // The contract: appendLineageRecord must run AFTER launchWorker
    // returns successfully so we never claim a chain link that
    // didn't actually spawn. We exercise this by handing
    // redispatchWithHandoff a payload that throws at launchWorker
    // AND a real lineageLogPath. The file should NOT exist after
    // the call.
    const dir = mkdtempSync(join(tmpdir(), "p1-4-order-"));
    const lineageLogPath = join(dir, "lineage.jsonl");
    try {
      registerWorker({
        workerSessionId: "ws-order-test",
        pid: 99999,
        agentId: "broken@nonexistent",
        taskId: "t",
        project: "p",
        spawnedAt: new Date(),
        originalPayload: {
          agent_id: "broken@nonexistent",
        } as never,
      });
      expect(() =>
        redispatchWithHandoff(
          "ws-order-test",
          "/tmp/handoff.json",
          undefined,
          { crossingRequestId: "req-never", lineageLogPath },
        ),
      ).toThrow();
      expect(existsSync(lineageLogPath)).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("P1-4: redispatchWithHandoff returns null without writing lineage when registry entry is missing", () => {
    // When the worker isn't in the registry (already pruned or
    // never registered), redispatch must return null AND not touch
    // the lineage file. Same defensive shape as the null-payload case.
    const dir = mkdtempSync(join(tmpdir(), "p1-4-missing-"));
    const lineageLogPath = join(dir, "lineage.jsonl");
    try {
      const result = redispatchWithHandoff(
        "ws-never-registered",
        "/tmp/x.json",
        undefined,
        { crossingRequestId: "req-x", lineageLogPath },
      );
      expect(result).toBeNull();
      expect(existsSync(lineageLogPath)).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
