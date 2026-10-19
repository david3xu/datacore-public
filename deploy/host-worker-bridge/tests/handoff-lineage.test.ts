import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  appendLineageRecord,
  lineageDepth,
  type LineageRecord,
} from "../src/handoff-lineage";

function sampleRecord(overrides: Partial<LineageRecord> = {}): LineageRecord {
  return {
    ts: "2026-06-09T13:45:00.000Z",
    child_session_id: "ws-codex-azure_gpt-5_4-20260609-abc",
    parent_session_id: "ws-codex-azure_gpt-5_4-20260609-def",
    crossing_request_id: "req-xyz-789",
    task_id: "demo-task-1",
    agent_id: "codex@azure-gpt-5.4",
    ...overrides,
  };
}

describe("appendLineageRecord (P1-4 — durable lineage JSONL writer)", () => {
  test("happy path: appends one JSON line to the file", () => {
    const dir = mkdtempSync(join(tmpdir(), "p1-4-lineage-"));
    const path = join(dir, "lineage.jsonl");
    try {
      const wrote = appendLineageRecord(path, sampleRecord());
      expect(wrote).toBe(true);
      expect(existsSync(path)).toBe(true);
      const content = readFileSync(path, "utf8");
      // One line, newline-terminated, parses as JSON
      expect(content.endsWith("\n")).toBe(true);
      const lines = content.split("\n").filter((l) => l.length > 0);
      expect(lines.length).toBe(1);
      const parsed = JSON.parse(lines[0]!) as LineageRecord;
      expect(parsed.child_session_id).toBe(sampleRecord().child_session_id);
      expect(parsed.parent_session_id).toBe(sampleRecord().parent_session_id);
      expect(parsed.crossing_request_id).toBe("req-xyz-789");
      expect(parsed.task_id).toBe("demo-task-1");
      expect(parsed.agent_id).toBe("codex@azure-gpt-5.4");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("3 sequential appends build a chain in JSONL (acceptance shape)", () => {
    // Acceptance from roadmap: "3 sequential handoffs, lineage chain
    // visible in JSONL". Exercises the file shape that operators
    // grep/jq.
    const dir = mkdtempSync(join(tmpdir(), "p1-4-chain-"));
    const path = join(dir, "lineage.jsonl");
    try {
      // ws-A is the root (no parent — operator-direct dispatch).
      // Handoff fires for ws-A → spawns ws-B. Then ws-B crosses,
      // spawns ws-C. Then ws-C crosses, spawns ws-D. So the file
      // gets THREE rows (one per fire), one for each child.
      appendLineageRecord(path, sampleRecord({
        child_session_id: "ws-B",
        parent_session_id: "ws-A",
        crossing_request_id: "req-1",
      }));
      appendLineageRecord(path, sampleRecord({
        child_session_id: "ws-C",
        parent_session_id: "ws-B",
        crossing_request_id: "req-2",
      }));
      appendLineageRecord(path, sampleRecord({
        child_session_id: "ws-D",
        parent_session_id: "ws-C",
        crossing_request_id: "req-3",
      }));
      const rows = readFileSync(path, "utf8")
        .split("\n")
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l) as LineageRecord);
      expect(rows.length).toBe(3);
      // Chain: A → B → C → D. Walk it.
      const parentOf = new Map<string, string>();
      for (const row of rows) parentOf.set(row.child_session_id, row.parent_session_id);
      expect(parentOf.get("ws-B")).toBe("ws-A");
      expect(parentOf.get("ws-C")).toBe("ws-B");
      expect(parentOf.get("ws-D")).toBe("ws-C");
      // ws-A is the chain root (not a child in any row).
      expect(parentOf.has("ws-A")).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("returns false when path is null (graceful opt-in-disabled)", () => {
    expect(appendLineageRecord(null, sampleRecord())).toBe(false);
  });

  test("returns false when path is empty / whitespace-only", () => {
    expect(appendLineageRecord("", sampleRecord())).toBe(false);
    expect(appendLineageRecord("   ", sampleRecord())).toBe(false);
  });

  test("throws on filesystem write error (misconfigured path)", () => {
    // Append to a path inside a nonexistent directory — fs throws
    // ENOENT. The function does NOT catch, so misconfiguration
    // surfaces immediately rather than silently dropping rows.
    expect(() =>
      appendLineageRecord("/nonexistent-dir-xyz/never/lineage.jsonl", sampleRecord()),
    ).toThrow();
  });
});

describe("lineageDepth (P1-4 — chain-walk utility)", () => {
  test("root session (no parent) has depth 0", () => {
    const parentOf = new Map<string, string>();
    const lookup = (sid: string): string | null => parentOf.get(sid) ?? null;
    expect(lineageDepth("ws-root", lookup)).toBe(0);
  });

  test("first successor has depth 1", () => {
    const parentOf = new Map([["ws-B", "ws-A"]]);
    const lookup = (sid: string): string | null => parentOf.get(sid) ?? null;
    expect(lineageDepth("ws-B", lookup)).toBe(1);
    expect(lineageDepth("ws-A", lookup)).toBe(0);
  });

  test("3-deep chain reports depth 3 for the tail", () => {
    // ws-A → ws-B → ws-C → ws-D
    const parentOf = new Map([
      ["ws-B", "ws-A"],
      ["ws-C", "ws-B"],
      ["ws-D", "ws-C"],
    ]);
    const lookup = (sid: string): string | null => parentOf.get(sid) ?? null;
    expect(lineageDepth("ws-D", lookup)).toBe(3);
    expect(lineageDepth("ws-C", lookup)).toBe(2);
    expect(lineageDepth("ws-B", lookup)).toBe(1);
    expect(lineageDepth("ws-A", lookup)).toBe(0);
  });

  test("returns -1 on cycle (defense against mis-restored registry)", () => {
    // Synthetic cycle ws-A → ws-B → ws-A. Cannot happen organically
    // because P0-2's generateWorkerSessionId is monotonic + unique,
    // but if registry state on disk is hand-edited or restored from
    // a stale snapshot we'd rather return a sentinel than loop forever.
    const parentOf = new Map([
      ["ws-A", "ws-B"],
      ["ws-B", "ws-A"],
    ]);
    const lookup = (sid: string): string | null => parentOf.get(sid) ?? null;
    expect(lineageDepth("ws-A", lookup)).toBe(-1);
    expect(lineageDepth("ws-B", lookup)).toBe(-1);
  });

  test("walks an unknown session (treats as root) without throwing", () => {
    // A sid the lookup doesn't know about returns null parent →
    // depth 0. This is the "operator-direct dispatch" shape: the
    // registry has no parentSessionId for the original.
    const parentOf = new Map<string, string>();
    const lookup = (sid: string): string | null => parentOf.get(sid) ?? null;
    expect(lineageDepth("ws-never-seen", lookup)).toBe(0);
  });
});
