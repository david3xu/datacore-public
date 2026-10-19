import { describe, expect, test } from "bun:test";

import {
  parseUsageRecord,
  shouldTriggerHandoff,
  tailJsonl,
} from "../src/handoff-usage.ts";
import type { UsageRecordSnapshot } from "../src/handoff-types.ts";

describe("parseUsageRecord (T4 JSONL line → snapshot)", () => {
  test("happy path: full record with worker_session_id", () => {
    const line = JSON.stringify({
      ts: "2026-06-09T00:00:00.000Z",
      request_id: "req-abc",
      worker_session_id: "ws-xyz",
      input_tokens: 100,
      output_tokens: 50,
      model: "azure-gpt-5.4-mini",
    });
    const rec = parseUsageRecord(line);
    expect(rec).not.toBeNull();
    expect(rec?.ts).toBe("2026-06-09T00:00:00.000Z");
    expect(rec?.request_id).toBe("req-abc");
    expect(rec?.worker_session_id).toBe("ws-xyz");
    expect(rec?.input_tokens).toBe(100);
    expect(rec?.output_tokens).toBe(50);
  });

  test("null worker_session_id preserved as null (untracked call)", () => {
    const line = JSON.stringify({
      ts: "2026-06-09T00:00:00.000Z",
      request_id: "req-abc",
      worker_session_id: null,
      input_tokens: 10,
      output_tokens: 5,
    });
    const rec = parseUsageRecord(line);
    expect(rec?.worker_session_id).toBeNull();
  });

  test("schema_version v1 records parse like v0 (P2-6)", () => {
    const line = JSON.stringify({
      schema_version: 1,
      ts: "2026-06-09T00:00:00.000Z",
      request_id: "req-v1",
      worker_session_id: "ws-v1",
      input_tokens: 3,
      output_tokens: 4,
    });
    const rec = parseUsageRecord(line);
    expect(rec?.request_id).toBe("req-v1");
    expect(rec?.worker_session_id).toBe("ws-v1");
  });

  test("missing worker_session_id treated as null", () => {
    const line = JSON.stringify({
      ts: "2026-06-09T00:00:00.000Z",
      request_id: "req-abc",
      input_tokens: 10,
      output_tokens: 5,
    });
    const rec = parseUsageRecord(line);
    expect(rec?.worker_session_id).toBeNull();
  });

  test("empty string worker_session_id treated as null", () => {
    // The cost middleware uses ?.trim() || null so empty strings
    // shouldn't reach the JSONL — but a malformed external writer
    // could put one there. Parser must be defensive.
    const line = JSON.stringify({
      ts: "2026-06-09T00:00:00.000Z",
      request_id: "req-abc",
      worker_session_id: "",
      input_tokens: 10,
      output_tokens: 5,
    });
    const rec = parseUsageRecord(line);
    expect(rec?.worker_session_id).toBeNull();
  });

  test("missing ts returns null (skip malformed)", () => {
    const line = JSON.stringify({ request_id: "req-abc" });
    expect(parseUsageRecord(line)).toBeNull();
  });

  test("missing request_id returns null", () => {
    const line = JSON.stringify({ ts: "2026-06-09T00:00:00.000Z" });
    expect(parseUsageRecord(line)).toBeNull();
  });

  test("malformed JSON returns null (orchestrator skips, doesn't crash)", () => {
    expect(parseUsageRecord("not-json")).toBeNull();
    expect(parseUsageRecord("{")).toBeNull();
    expect(parseUsageRecord('{"ts":')).toBeNull();
  });

  test("empty/whitespace lines return null", () => {
    expect(parseUsageRecord("")).toBeNull();
    expect(parseUsageRecord("   ")).toBeNull();
    expect(parseUsageRecord("\n")).toBeNull();
  });

  test("non-number tokens treated as null", () => {
    const line = JSON.stringify({
      ts: "2026-06-09T00:00:00.000Z",
      request_id: "req-abc",
      worker_session_id: "ws-xyz",
      input_tokens: "100", // wrong type — string
      output_tokens: null,
    });
    const rec = parseUsageRecord(line);
    expect(rec?.input_tokens).toBeNull();
    expect(rec?.output_tokens).toBeNull();
  });
});

describe("shouldTriggerHandoff (pure predicate)", () => {
  test("true at exact threshold", () => {
    expect(shouldTriggerHandoff(1000, 1000)).toBe(true);
  });

  test("true above threshold", () => {
    expect(shouldTriggerHandoff(1001, 1000)).toBe(true);
    expect(shouldTriggerHandoff(99999, 1000)).toBe(true);
  });

  test("false below threshold", () => {
    expect(shouldTriggerHandoff(999, 1000)).toBe(false);
    expect(shouldTriggerHandoff(0, 1000)).toBe(false);
  });

  test("false when threshold is zero (defensive — config layer rejects this)", () => {
    expect(shouldTriggerHandoff(1000, 0)).toBe(false);
  });

  test("false when threshold is negative (defensive)", () => {
    expect(shouldTriggerHandoff(1000, -1)).toBe(false);
  });
});

describe("tailJsonl (file watch with injected deps)", () => {
  test("yields records as the file grows, processes each line once", async () => {
    // Virtual file: orchestrator polls statSize + readFile.
    let fileContent = "";
    const records: UsageRecordSnapshot[] = [];
    const sleepCalls: number[] = [];

    const handle = tailJsonl(
      "/virtual/path",
      50,
      (r) => records.push(r),
      {
        sleep: async (ms): Promise<void> => {
          sleepCalls.push(ms);
          // Mutate the file as the orchestrator sleeps to simulate
          // the cost middleware appending records.
          if (sleepCalls.length === 1) {
            fileContent += JSON.stringify({
              ts: "t1", request_id: "r1", worker_session_id: "ws-1",
              input_tokens: 10, output_tokens: 5,
            }) + "\n";
          } else if (sleepCalls.length === 2) {
            fileContent += JSON.stringify({
              ts: "t2", request_id: "r2", worker_session_id: "ws-1",
              input_tokens: 20, output_tokens: 8,
            }) + "\n";
          } else if (sleepCalls.length >= 3) {
            handle.stop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      },
    );

    await handle.done;
    expect(records.length).toBe(2);
    expect(records[0]?.request_id).toBe("r1");
    expect(records[1]?.request_id).toBe("r2");
  });

  test("handles partial-line leftover correctly", async () => {
    let fileContent = "";
    const records: UsageRecordSnapshot[] = [];
    const sleepCalls: number[] = [];
    const fullLine = JSON.stringify({
      ts: "t1", request_id: "r1", worker_session_id: "ws-1",
      input_tokens: 10, output_tokens: 5,
    }) + "\n";

    const handle = tailJsonl(
      "/virtual/path",
      50,
      (r) => records.push(r),
      {
        sleep: async (ms): Promise<void> => {
          sleepCalls.push(ms);
          if (sleepCalls.length === 1) {
            // Write half a line (no \n yet).
            fileContent = fullLine.slice(0, fullLine.length - 10);
          } else if (sleepCalls.length === 2) {
            // Complete the line.
            fileContent = fullLine;
          } else {
            handle.stop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      },
    );

    await handle.done;
    expect(records.length).toBe(1);
    expect(records[0]?.request_id).toBe("r1");
  });

  test("skips malformed lines without crashing", async () => {
    let fileContent = "";
    const records: UsageRecordSnapshot[] = [];
    const sleepCalls: number[] = [];

    const handle = tailJsonl(
      "/virtual/path",
      50,
      (r) => records.push(r),
      {
        sleep: async (): Promise<void> => {
          sleepCalls.push(1);
          if (sleepCalls.length === 1) {
            // Two lines: one malformed, one good.
            fileContent =
              "not-json\n" +
              JSON.stringify({
                ts: "t1", request_id: "r1", worker_session_id: "ws-1",
                input_tokens: 10, output_tokens: 5,
              }) + "\n";
          } else {
            handle.stop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      },
    );

    await handle.done;
    expect(records.length).toBe(1);
    expect(records[0]?.request_id).toBe("r1");
  });
});

describe("tailJsonl — file shrink reset (P0-7)", () => {
  test("resets lastConsumedByte when statSize drops (rotation detected)", async () => {
    let fileContent = "";
    let phase = 0;
    const records: UsageRecordSnapshot[] = [];
    const sleepCalls: number[] = [];
    let handleStop = (): void => {};

    const handle = tailJsonl(
      "/virtual",
      1,
      (r) => records.push(r),
      {
        sleep: async (): Promise<void> => {
          sleepCalls.push(1);
          if (phase === 0) {
            // Phase 0: feed two complete records into the "pre-rotation" file
            fileContent =
              JSON.stringify({ ts: "t1", request_id: "r1", worker_session_id: "ws-a", input_tokens: 10, output_tokens: 5 }) + "\n" +
              JSON.stringify({ ts: "t2", request_id: "r2", worker_session_id: "ws-a", input_tokens: 10, output_tokens: 5 }) + "\n";
            phase = 1;
          } else if (phase === 1) {
            // Phase 1: simulate rotation by shrinking the file —
            // the prior content went elsewhere, this is the fresh file
            // with a single new record
            fileContent =
              JSON.stringify({ ts: "t3", request_id: "r3", worker_session_id: "ws-b", input_tokens: 10, output_tokens: 5 }) + "\n";
            phase = 2;
          } else {
            // Phase 2: stop
            handleStop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      },
    );
    handleStop = handle.stop;

    await handle.done;
    // Saw 2 pre-rotation records + 1 post-rotation record. The
    // post-rotation one would have been SILENTLY SKIPPED before the
    // file-shrink reset (because lastConsumedByte would still be
    // pointing past the new file's tiny size).
    expect(records.length).toBe(3);
    expect(records[0]!.request_id).toBe("r1");
    expect(records[1]!.request_id).toBe("r2");
    expect(records[2]!.request_id).toBe("r3");
  });

  test("file shrink to empty still works (rotation to brand-new empty file)", async () => {
    let fileContent = "";
    let phase = 0;
    const records: UsageRecordSnapshot[] = [];
    let handleStop = (): void => {};

    const handle = tailJsonl(
      "/virtual",
      1,
      (r) => records.push(r),
      {
        sleep: async (): Promise<void> => {
          if (phase === 0) {
            fileContent =
              JSON.stringify({ ts: "t1", request_id: "r1", worker_session_id: "ws-a", input_tokens: 10, output_tokens: 5 }) + "\n";
            phase = 1;
          } else if (phase === 1) {
            fileContent = ""; // rotated, new file empty so far
            phase = 2;
          } else if (phase === 2) {
            // New record arrives in the rotated file
            fileContent =
              JSON.stringify({ ts: "t2", request_id: "r2", worker_session_id: "ws-b", input_tokens: 10, output_tokens: 5 }) + "\n";
            phase = 3;
          } else {
            handleStop();
          }
        },
        statSize: () => fileContent.length,
        readFile: () => fileContent,
      },
    );
    handleStop = handle.stop;

    await handle.done;
    expect(records.length).toBe(2);
    expect(records[1]!.request_id).toBe("r2");
  });
});


// ───────────────────────────────────────────────────────────────────
// P1-6 (product-readiness 2026-06-09): orchestrator metrics endpoint.
// Pure-function tests for formatPrometheusMetrics + integration tests
// that drive orchestrateHandoff with synthetic records and assert
// metricsSnapshot() reflects the expected state.
// ───────────────────────────────────────────────────────────────────
