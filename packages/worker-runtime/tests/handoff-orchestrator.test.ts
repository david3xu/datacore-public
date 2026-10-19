import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { persistTriggeredToDisk, readHandoffFile } from "../src/handoff-files.ts";
import { orchestrateHandoff } from "../src/handoff-orchestrator.ts";
import type { HandoffTriggerEvent } from "../src/handoff-types.ts";

describe("orchestrateHandoff (main loop: trigger exactly once per session)", () => {
  test("fires onHandoffTriggered when cumulative crosses threshold", async () => {
    let fileContent = "";
    const events: HandoffTriggerEvent[] = [];
    const sleepCalls: number[] = [];

    const handle = orchestrateHandoff({
      config: {
        thresholdTokens: 50,
        jsonlPath: "/virtual/path",
        pollIntervalMs: 50, handoffOutputDir: null, statePath: null, maxTrackedSessions: null,
      },
      onHandoffTriggered: (e) => events.push(e),
      now: () => 1000000,
      sleep: async (): Promise<void> => {
        sleepCalls.push(1);
        // Drip-feed 3 records: ws-1 reaches 60 tokens (above 50)
        // on the second record. Threshold should fire then.
        if (sleepCalls.length === 1) {
          fileContent += JSON.stringify({
            ts: "t1", request_id: "r1", worker_session_id: "ws-1",
            input_tokens: 20, output_tokens: 10, // 30 cumulative
          }) + "\n";
        } else if (sleepCalls.length === 2) {
          fileContent += JSON.stringify({
            ts: "t2", request_id: "r2", worker_session_id: "ws-1",
            input_tokens: 20, output_tokens: 10, // 60 cumulative — fires
          }) + "\n";
        } else if (sleepCalls.length === 3) {
          fileContent += JSON.stringify({
            ts: "t3", request_id: "r3", worker_session_id: "ws-1",
            input_tokens: 20, output_tokens: 10, // 90 cumulative — must NOT re-fire
          }) + "\n";
        } else {
          handle.stop();
        }
      },
      statSize: () => fileContent.length,
      readFile: () => fileContent,
    });

    await handle.done;
    expect(events.length).toBe(1);
    expect(events[0]?.workerSessionId).toBe("ws-1");
    expect(events[0]?.cumulativeTokens).toBe(60);
    expect(events[0]?.thresholdTokens).toBe(50);
    expect(events[0]?.triggeredAt).toBe(1000000);
    expect(events[0]?.crossingRecord.request_id).toBe("r2");
  });

  test("ignores records with null worker_session_id (untracked calls)", async () => {
    let fileContent = "";
    const events: HandoffTriggerEvent[] = [];
    const sleepCalls: number[] = [];

    const handle = orchestrateHandoff({
      config: {
        thresholdTokens: 50,
        jsonlPath: "/virtual/path",
        pollIntervalMs: 50, handoffOutputDir: null, statePath: null, maxTrackedSessions: null,
      },
      onHandoffTriggered: (e) => events.push(e),
      sleep: async (): Promise<void> => {
        sleepCalls.push(1);
        if (sleepCalls.length === 1) {
          // Untracked call exceeds threshold — must NOT fire.
          fileContent += JSON.stringify({
            ts: "t1", request_id: "r1", worker_session_id: null,
            input_tokens: 100, output_tokens: 50,
          }) + "\n";
        } else {
          handle.stop();
        }
      },
      statSize: () => fileContent.length,
      readFile: () => fileContent,
    });

    await handle.done;
    expect(events.length).toBe(0);
  });

  test("tracks multiple sessions independently", async () => {
    let fileContent = "";
    const events: HandoffTriggerEvent[] = [];
    const sleepCalls: number[] = [];

    const handle = orchestrateHandoff({
      config: {
        thresholdTokens: 100,
        jsonlPath: "/virtual/path",
        pollIntervalMs: 50, handoffOutputDir: null, statePath: null, maxTrackedSessions: null,
      },
      onHandoffTriggered: (e) => events.push(e),
      sleep: async (): Promise<void> => {
        sleepCalls.push(1);
        if (sleepCalls.length === 1) {
          fileContent += JSON.stringify({
            ts: "t1", request_id: "r1", worker_session_id: "ws-a",
            input_tokens: 60, output_tokens: 0,
          }) + "\n";
          fileContent += JSON.stringify({
            ts: "t2", request_id: "r2", worker_session_id: "ws-b",
            input_tokens: 60, output_tokens: 0,
          }) + "\n";
        } else if (sleepCalls.length === 2) {
          // ws-a crosses 100 first.
          fileContent += JSON.stringify({
            ts: "t3", request_id: "r3", worker_session_id: "ws-a",
            input_tokens: 50, output_tokens: 0, // ws-a: 110
          }) + "\n";
        } else if (sleepCalls.length === 3) {
          // ws-b crosses next.
          fileContent += JSON.stringify({
            ts: "t4", request_id: "r4", worker_session_id: "ws-b",
            input_tokens: 50, output_tokens: 0, // ws-b: 110
          }) + "\n";
        } else {
          handle.stop();
        }
      },
      statSize: () => fileContent.length,
      readFile: () => fileContent,
    });

    await handle.done;
    expect(events.length).toBe(2);
    expect(events.map((e) => e.workerSessionId).sort()).toEqual(["ws-a", "ws-b"]);
  });

  test("writes a handoff file when handoffOutputDir is configured", async () => {
    // End-to-end test: orchestrator detects threshold cross, writes
    // the handoff file to disk, receiver-side readHandoffFile picks
    // it up. This is the load-bearing round-trip behavior — without
    // it, the dispatch loop can't restart the worker with summary.
    const handoffDir = mkdtempSync(join(tmpdir(), "datacore-t9-handoff-"));
    try {
      let fileContent = "";
      const events: HandoffTriggerEvent[] = [];
      const sleepCalls: number[] = [];

      const handle = orchestrateHandoff({
        config: {
          thresholdTokens: 50,
          jsonlPath: "/virtual/path",
          pollIntervalMs: 50,
          handoffOutputDir: handoffDir,
          statePath: null,
          maxTrackedSessions: null,
        },
        onHandoffTriggered: (e) => events.push(e),
        now: () => 1700000000000,
        sleep: async (): Promise<void> => {
          sleepCalls.push(1);
          if (sleepCalls.length === 1) {
            fileContent += JSON.stringify({
              ts: "t1", request_id: "r1", worker_session_id: "ws-disk",
              input_tokens: 60, output_tokens: 0, // crosses immediately
            }) + "\n";
          } else {
            handle.stop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      });

      await handle.done;
      expect(events.length).toBe(1);
      // File appeared on disk.
      const expectedPath = join(handoffDir, "ws-disk.handoff.json");
      expect(existsSync(expectedPath)).toBe(true);
      // File parses back into the same event the callback saw.
      const fromDisk = readHandoffFile(expectedPath);
      expect(fromDisk).not.toBeNull();
      expect(fromDisk?.workerSessionId).toBe("ws-disk");
      expect(fromDisk?.cumulativeTokens).toBe(60);
      expect(fromDisk?.triggeredAt).toBe(1700000000000);
      expect(fromDisk?.crossingRecord.request_id).toBe("r1");
    } finally {
      rmSync(handoffDir, { force: true, recursive: true });
    }
  });
});


// ───────────────────────────────────────────────────────────────────
// P0-9 — Triggered-set persistence (added 2026-06-09 after audit)
// ───────────────────────────────────────────────────────────────────

describe("orchestrateHandoff — statePath persistence (P0-9)", () => {
  // Pattern note: uses the same sleep-injection idiom as the existing
  // "writes a handoff file when handoffOutputDir is configured" test
  // above. Instead of `setTimeout(50)` for synchronization (which
  // starves the event loop due to the tail loop's microtask-only
  // yields), we drive content + stop() from inside the injected
  // sleep. This is the proven pattern in this file.

  test("persists triggered set to disk after each trigger fire", async () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const statePath = join(dir, "orchestrator-state.json");
      let fileContent = "";
      const triggers: HandoffTriggerEvent[] = [];
      const sleepCalls: number[] = [];

      const handle = orchestrateHandoff({
        config: {
          thresholdTokens: 100,
          jsonlPath: "/virtual",
          pollIntervalMs: 1,
          handoffOutputDir: null,
          statePath,
          maxTrackedSessions: null,
        },
        onHandoffTriggered: (e) => triggers.push(e),
        now: () => 1700000000000,
        sleep: async (): Promise<void> => {
          sleepCalls.push(1);
          if (sleepCalls.length === 1) {
            // Feed two records — second one crosses threshold (60+70=130 > 100)
            fileContent +=
              JSON.stringify({ ts: "t1", request_id: "r1", worker_session_id: "ws-a", input_tokens: 40, output_tokens: 20 }) + "\n" +
              JSON.stringify({ ts: "t2", request_id: "r2", worker_session_id: "ws-a", input_tokens: 40, output_tokens: 30 }) + "\n";
          } else {
            handle.stop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      });

      await handle.done;
      expect(triggers.length).toBe(1);
      expect(triggers[0]!.workerSessionId).toBe("ws-a");
      // State file written
      expect(existsSync(statePath)).toBe(true);
      const persisted = JSON.parse(readFileSync(statePath, "utf8"));
      expect(persisted).toEqual(["ws-a"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("loads triggered set from disk on startup → does NOT re-fire for prior sessions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const statePath = join(dir, "orchestrator-state.json");
      // Pre-seed the state file as if a prior orchestrator already triggered for ws-a
      persistTriggeredToDisk(statePath, new Set(["ws-a"]));

      let fileContent = "";
      const triggers: HandoffTriggerEvent[] = [];
      const sleepCalls: number[] = [];

      const handle = orchestrateHandoff({
        config: {
          thresholdTokens: 50,
          jsonlPath: "/virtual",
          pollIntervalMs: 1,
          handoffOutputDir: null,
          statePath,
          maxTrackedSessions: null,
        },
        onHandoffTriggered: (e) => triggers.push(e),
        now: () => 1700000000000,
        sleep: async (): Promise<void> => {
          sleepCalls.push(1);
          if (sleepCalls.length === 1) {
            // ws-a would cross threshold (70 tokens) but is in disk-loaded triggered set
            // ws-b is new, also crosses (70 tokens), should fire
            fileContent +=
              JSON.stringify({ ts: "t1", request_id: "r1", worker_session_id: "ws-a", input_tokens: 40, output_tokens: 30 }) + "\n" +
              JSON.stringify({ ts: "t2", request_id: "r2", worker_session_id: "ws-b", input_tokens: 40, output_tokens: 30 }) + "\n";
          } else {
            handle.stop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      });

      await handle.done;
      // ws-a was already triggered (loaded from disk) — no re-fire
      // ws-b is new — fires once
      expect(triggers.length).toBe(1);
      expect(triggers[0]!.workerSessionId).toBe("ws-b");
      // State file now contains both
      const persisted = new Set(JSON.parse(readFileSync(statePath, "utf8")) as string[]);
      expect(persisted.has("ws-a")).toBe(true);
      expect(persisted.has("ws-b")).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("statePath=null preserves prior in-memory-only behavior (no state file written)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const wouldBeStatePath = join(dir, "orchestrator-state.json");
      let fileContent = "";
      const triggers: HandoffTriggerEvent[] = [];
      const sleepCalls: number[] = [];

      const handle = orchestrateHandoff({
        config: {
          thresholdTokens: 50,
          jsonlPath: "/virtual",
          pollIntervalMs: 1,
          handoffOutputDir: null,
          statePath: null,
          maxTrackedSessions: null,
        },
        onHandoffTriggered: (e) => triggers.push(e),
        now: () => 1700000000000,
        sleep: async (): Promise<void> => {
          sleepCalls.push(1);
          if (sleepCalls.length === 1) {
            fileContent +=
              JSON.stringify({ ts: "t1", request_id: "r1", worker_session_id: "ws-a", input_tokens: 60, output_tokens: 20 }) + "\n";
          } else {
            handle.stop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      });

      await handle.done;
      expect(triggers.length).toBe(1);
      // No state file was created (statePath: null)
      expect(existsSync(wouldBeStatePath)).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});


// ───────────────────────────────────────────────────────────────────
// P0-7 — file shrink reset (added 2026-06-09)
// When the cost middleware rotates llm-usage.jsonl (P0-7), the file
// shrinks. The orchestrator must detect this and reset its byte
// offset so records in the new file aren't silently skipped.
// ───────────────────────────────────────────────────────────────────

describe("orchestrateHandoff — session LRU eviction (P2-7)", () => {
  test("evicts the oldest idle session when maxTrackedSessions is exceeded", async () => {
    let fileContent = "";
    const sleepCalls: number[] = [];
    let tick = 0;
    const handle = orchestrateHandoff({
      config: {
        thresholdTokens: 10_000,
        jsonlPath: "/virtual",
        pollIntervalMs: 1,
        handoffOutputDir: null,
        statePath: null,
        maxTrackedSessions: 1,
      },
      onHandoffTriggered: () => {},
      now: () => 1_700_000_000_000 + ++tick,
      sleep: async (): Promise<void> => {
        sleepCalls.push(1);
        if (sleepCalls.length === 1) {
          fileContent = [
            JSON.stringify({ ts: "t1", request_id: "r1", worker_session_id: "ws-a", input_tokens: 1, output_tokens: 0 }),
            JSON.stringify({ ts: "t2", request_id: "r2", worker_session_id: "ws-b", input_tokens: 1, output_tokens: 0 }),
          ].join("\n") + "\n";
        } else {
          handle.stop();
        }
      },
      statSize: () => fileContent.length,
      readFile: () => fileContent,
    });
    await handle.done;
    const snap = handle.metricsSnapshot();
    expect(snap.sessionsTracked).toBe(1);
    expect(snap.sessionTokens.has("ws-a")).toBe(false);
    expect(snap.sessionTokens.has("ws-b")).toBe(true);
  });
});
