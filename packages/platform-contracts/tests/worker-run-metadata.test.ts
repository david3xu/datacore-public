// This parser is the ONLY attribution key for a worker run log. Every fallback
// that previously stood in for it -- agent name, filename, timestamp window,
// workspace path -- is exactly what leaked one project's sessions into another
// project's evidence bundle. So it is tested directly rather than only through
// the exporter: if it accepts a record it should not, contaminated evidence
// becomes shippable again, and nothing downstream will catch it.

import { describe, expect, test } from "bun:test";

import {
  parseWorkerRunMetadata,
  WORKER_RUN_METADATA_TYPE,
  WORKER_RUN_METADATA_VERSION,
  type WorkerRunMetadataV1,
} from "../index.ts";

function valid(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    agent_id: "claude-worker@sonnet",
    project: "micro1-frontier-2026",
    schema_version: WORKER_RUN_METADATA_VERSION,
    started_at: "2026-08-29T10:03:44.000Z",
    task_id: "T-1",
    type: WORKER_RUN_METADATA_TYPE,
    worker_session_id: "ws-abc",
    ...overrides,
  };
}

describe("worker run metadata contract", () => {
  test("accepts a well-formed record and returns it normalised", () => {
    const parsed = parseWorkerRunMetadata(valid());
    expect(parsed).toBeDefined();
    expect(parsed?.project).toBe("micro1-frontier-2026");
    expect(parsed?.task_id).toBe("T-1");
    expect(parsed?.agent_id).toBe("claude-worker@sonnet");
    expect(parsed?.worker_session_id).toBe("ws-abc");
  });

  test("trims surrounding whitespace rather than treating it as identity", () => {
    const parsed = parseWorkerRunMetadata(valid({ project: "  p  ", task_id: " T-2 " }));
    expect(parsed?.project).toBe("p");
    expect(parsed?.task_id).toBe("T-2");
  });

  test("carries the optional fields through when present", () => {
    const parsed = parseWorkerRunMetadata(valid({ attempt: 2, executor_id: "ex-1", lease_id: "lease-1" }));
    expect(parsed?.attempt).toBe(2);
    expect(parsed?.executor_id).toBe("ex-1");
    expect(parsed?.lease_id).toBe("lease-1");
  });

  test("omits optional fields entirely when absent", () => {
    const parsed = parseWorkerRunMetadata(valid());
    expect(parsed).toBeDefined();
    expect("attempt" in (parsed as object)).toBe(false);
    expect("executor_id" in (parsed as object)).toBe(false);
    expect("lease_id" in (parsed as object)).toBe(false);
  });

  describe("rejects anything it cannot vouch for", () => {
    const cases: readonly (readonly [string, unknown])[] = [
      ["a non-object", "worker_run_metadata"],
      ["null", null],
      ["an array", [valid()]],
      ["a foreign type tag", valid({ type: "assistant" })],
      ["a future schema version", valid({ schema_version: 2 })],
      ["a stringified schema version", valid({ schema_version: "1" })],
      ["a missing project", valid({ project: undefined })],
      ["an empty project", valid({ project: "   " })],
      ["a non-string project", valid({ project: 42 })],
      ["a missing task_id", valid({ task_id: undefined })],
      ["a missing agent_id", valid({ agent_id: "" })],
      ["a missing worker_session_id", valid({ worker_session_id: "" })],
      ["an unparseable started_at", valid({ started_at: "not-a-date" })],
      ["a non-string started_at", valid({ started_at: 1_756_461_824_000 })],
      ["a zero attempt", valid({ attempt: 0 })],
      ["a negative attempt", valid({ attempt: -1 })],
      ["a fractional attempt", valid({ attempt: 1.5 })],
      ["a stringified attempt", valid({ attempt: "2" })],
      ["a present-but-empty executor_id", valid({ executor_id: "  " })],
      ["a present-but-empty lease_id", valid({ lease_id: "" })],
      ["a non-string lease_id", valid({ lease_id: 7 })],
    ];
    for (const [label, value] of cases) {
      test(label, () => {
        expect(parseWorkerRunMetadata(value)).toBeUndefined();
      });
    }
  });

  test("a record that survives JSON round-tripping still parses", () => {
    // The bridge writes this as the first line of a log file and the exporter
    // reads it back with JSON.parse. Anything lost in that trip is lost attribution.
    const original = parseWorkerRunMetadata(valid({ attempt: 3, executor_id: "ex", lease_id: "l" }));
    expect(original).toBeDefined();
    const round = parseWorkerRunMetadata(JSON.parse(JSON.stringify(original)) as unknown);
    expect(round).toEqual(original as WorkerRunMetadataV1);
  });
});
