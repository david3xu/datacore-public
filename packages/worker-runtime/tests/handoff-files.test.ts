import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  formatHandoffInjectionText,
  handoffFilePathFor,
  loadTriggeredFromDisk,
  parseStructuredSummary,
  persistTriggeredToDisk,
  readHandoffFile,
} from "../src/handoff-files.ts";
import type { HandoffTriggerEvent } from "../src/handoff-types.ts";

describe("handoffFilePathFor (handoff file naming)", () => {
  test("returns null when handoffOutputDir is null", () => {
    expect(handoffFilePathFor(null, "ws-a")).toBeNull();
  });

  test("returns null for empty session id (defensive)", () => {
    expect(handoffFilePathFor("/var/handoffs", "")).toBeNull();
  });

  test("happy path: builds path from dir + sanitized session id", () => {
    expect(handoffFilePathFor("/var/handoffs", "ws-abc-123")).toBe("/var/handoffs/ws-abc-123.handoff.json");
  });

  test("sanitizes path-traversal-friendly characters in session id", () => {
    // Worker session ids are caller-supplied — must NOT allow them
    // to escape the handoff dir. ../../etc/passwd would be a real
    // problem; the sanitizer replaces any non-[A-Za-z0-9._-] char.
    expect(handoffFilePathFor("/var/handoffs", "../../../etc/passwd")).toBe("/var/handoffs/.._.._.._etc_passwd.handoff.json");
    expect(handoffFilePathFor("/var/handoffs", "ws/with/slashes")).toBe("/var/handoffs/ws_with_slashes.handoff.json");
  });
});

describe("readHandoffFile (receiver-side parser)", () => {
  test("returns null when file does not exist", () => {
    expect(readHandoffFile("/nonexistent/path.handoff.json")).toBeNull();
  });

  test("returns null when file is malformed JSON", () => {
    const tmp = mkdtempSync(join(tmpdir(), "datacore-t9-"));
    try {
      const fp = join(tmp, "malformed.handoff.json");
      writeFileSync(fp, "not-json");
      expect(readHandoffFile(fp)).toBeNull();
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });

  test("returns null when file is missing required fields", () => {
    const tmp = mkdtempSync(join(tmpdir(), "datacore-t9-"));
    try {
      const fp = join(tmp, "incomplete.handoff.json");
      writeFileSync(fp, JSON.stringify({ workerSessionId: "ws-a" /* missing the rest */ }));
      expect(readHandoffFile(fp)).toBeNull();
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });

  test("happy path: parses a well-formed handoff file", () => {
    const tmp = mkdtempSync(join(tmpdir(), "datacore-t9-"));
    try {
      const fp = join(tmp, "good.handoff.json");
      const event: HandoffTriggerEvent = {
        workerSessionId: "ws-a",
        cumulativeTokens: 1234,
        thresholdTokens: 1000,
        triggeredAt: 1700000000000,
        crossingRecord: {
          ts: "2026-06-09T00:00:00.000Z",
          request_id: "req-x",
          worker_session_id: "ws-a",
          input_tokens: 100,
          output_tokens: 50,
        },
      };
      writeFileSync(fp, JSON.stringify(event, null, 2));
      const parsed = readHandoffFile(fp);
      expect(parsed).not.toBeNull();
      expect(parsed?.workerSessionId).toBe("ws-a");
      expect(parsed?.cumulativeTokens).toBe(1234);
      expect(parsed?.crossingRecord.request_id).toBe("req-x");
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });
});

describe("loadTriggeredFromDisk (P0-9)", () => {
  test("returns empty set when statePath is null", () => {
    expect(loadTriggeredFromDisk(null).size).toBe(0);
  });

  test("returns empty set when file does not exist", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const missing = join(dir, "does-not-exist.json");
      expect(loadTriggeredFromDisk(missing).size).toBe(0);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("happy path: reads valid JSON array of session ids", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      writeFileSync(path, JSON.stringify(["ws-a", "ws-b", "ws-c"]));
      const loaded = loadTriggeredFromDisk(path);
      expect(loaded.size).toBe(3);
      expect(loaded.has("ws-a")).toBe(true);
      expect(loaded.has("ws-b")).toBe(true);
      expect(loaded.has("ws-c")).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("malformed JSON → empty set (orchestrator startup never crashes)", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      writeFileSync(path, "{not valid json");
      expect(loadTriggeredFromDisk(path).size).toBe(0);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("non-array JSON → empty set (defensive)", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      writeFileSync(path, JSON.stringify({ ws_a: true, ws_b: true }));
      expect(loadTriggeredFromDisk(path).size).toBe(0);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("filters out non-string array entries (defensive)", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      writeFileSync(path, JSON.stringify(["ws-a", 42, null, "", "ws-b", { x: 1 }]));
      const loaded = loadTriggeredFromDisk(path);
      expect(loaded.size).toBe(2);
      expect(loaded.has("ws-a")).toBe(true);
      expect(loaded.has("ws-b")).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("persistTriggeredToDisk (P0-9)", () => {
  test("returns false when statePath is null (no-op)", () => {
    expect(persistTriggeredToDisk(null, new Set(["ws-a"]))).toBe(false);
  });

  test("writes a parseable JSON array of session ids", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      const ok = persistTriggeredToDisk(path, new Set(["ws-a", "ws-b"]));
      expect(ok).toBe(true);
      expect(existsSync(path)).toBe(true);
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed.sort()).toEqual(["ws-a", "ws-b"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("creates parent directory if missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "nested", "subdir", "state.json");
      const ok = persistTriggeredToDisk(path, new Set(["ws-a"]));
      expect(ok).toBe(true);
      expect(existsSync(path)).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("atomic write: leaves no .tmp file after successful write", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      persistTriggeredToDisk(path, new Set(["ws-a"]));
      expect(existsSync(path)).toBe(true);
      expect(existsSync(`${path}.tmp`)).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("overwrites prior state (each persist is the new full set)", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      persistTriggeredToDisk(path, new Set(["ws-a", "ws-b"]));
      persistTriggeredToDisk(path, new Set(["ws-c"]));
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      expect(parsed).toEqual(["ws-c"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("empty set persists as empty array (not as missing file)", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      persistTriggeredToDisk(path, new Set());
      expect(existsSync(path)).toBe(true);
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual([]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("round-trip: persisted set is fully recoverable via loadTriggeredFromDisk", () => {
    const dir = mkdtempSync(join(tmpdir(), "orch-state-"));
    try {
      const path = join(dir, "state.json");
      const original = new Set(["ws-aaa", "ws-bbb", "ws-ccc-with-special_chars.123"]);
      persistTriggeredToDisk(path, original);
      const reloaded = loadTriggeredFromDisk(path);
      expect(reloaded.size).toBe(original.size);
      for (const wsid of original) {
        expect(reloaded.has(wsid)).toBe(true);
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("Gap 7 — structured handoff summary (Phase A contract)", () => {
  test("parseStructuredSummary coerces valid shapes and drops invalid entries", () => {
    const parsed = parseStructuredSummary({
      decisions_made: [
        { text: "Chose event-log derivation", event_id: "019e-aaaa" },
        { text: "" }, // dropped: empty text
        { event_id: "no-text" }, // dropped: missing text
        "not-an-object", // dropped
      ],
      files_touched: [{ text: "services/runtime/src/features/tasks/readiness.ts" }],
      open_questions: "not-an-array", // coerced to []
      // next_steps absent entirely -> []
    });
    expect(parsed).toEqual({
      decisions_made: [{ text: "Chose event-log derivation", event_id: "019e-aaaa" }],
      files_touched: [{ text: "services/runtime/src/features/tasks/readiness.ts" }],
      open_questions: [],
      next_steps: [],
    });
    expect(parseStructuredSummary(null)).toBeNull();
    expect(parseStructuredSummary("a string")).toBeNull();
    expect(parseStructuredSummary([1, 2])).toBeNull();
  });

  test("formatHandoffInjectionText renders narrative plus structured sections", () => {
    const text = formatHandoffInjectionText({
      summary: "Continuing prior session: narrative block.",
      structuredSummary: {
        decisions_made: [{ text: "Use warm_start", event_id: "dec-1" }],
        files_touched: [],
        open_questions: [{ text: "Open item?", event_id: "q-1" }],
        next_steps: [{ text: "Task in_progress: finish", event_id: "brief-1" }],
      },
    });
    expect(text).toContain("Continuing prior session: narrative block.");
    expect(text).toContain("Structured handoff:");
    expect(text).toContain("Decisions made:");
    expect(text).toContain("Use warm_start (event dec-1)");
    expect(text).toContain("Open questions:");
    expect(text).toContain("Next steps:");
  });

});
