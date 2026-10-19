// A worker that exits without closing its task has usually said why. That
// explanation lived only in the run log, so Runtime recorded "exited code=0" and
// a reader saw an unexplained failure.
//
// The case that prompted this: the worker was asked to append a line asserting
// something had been verified when no verification had happened. It refused,
// declining to write a false attestation into a tracked file, and cited the
// repository's own rule back. Sound reasoning, discarded -- a considered refusal
// presented as a crash.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { readWorkerFinalMessage, WORKER_FINAL_MESSAGE_LIMIT } from "../src/workers/dispatch-failure-watchdog";

function log(lines: readonly unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), "worker-final-"));
  const path = join(dir, "run.log");
  writeFileSync(path, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"), "utf8");
  return path;
}

describe("readWorkerFinalMessage", () => {
  test("recovers the worker's closing statement", () => {
    const refusal =
      "I want to flag something before doing this rather than just comply. "
      + "I'd just be writing a false attestation into a tracked file.";
    const path = log([
      { type: "worker_run_metadata", schema_version: 1, project: "p", task_id: "T" },
      { type: "assistant" },
      { type: "result", subtype: "success", result: refusal },
    ]);
    try {
      expect(readWorkerFinalMessage(path)).toBe(refusal);
    } finally { rmSync(path, { force: true }); }
  });

  test("takes the last result when a run produced several", () => {
    const path = log([
      { type: "result", result: "first" },
      { type: "result", result: "final" },
    ]);
    try {
      expect(readWorkerFinalMessage(path)).toBe("final");
    } finally { rmSync(path, { force: true }); }
  });

  test("truncates rather than putting an unbounded blob on an event", () => {
    const path = log([{ type: "result", result: "x".repeat(WORKER_FINAL_MESSAGE_LIMIT + 500) }]);
    try {
      const got = readWorkerFinalMessage(path) ?? "";
      expect(got.length).toBe(WORKER_FINAL_MESSAGE_LIMIT + 1);
      expect(got.endsWith("\u2026")).toBe(true);
    } finally { rmSync(path, { force: true }); }
  });

  test("ignores a result-shaped line that is not a result record", () => {
    // Worker output must not be able to author the failure explanation.
    const path = log([{ type: "assistant", result: "impersonated" }]);
    try {
      expect(readWorkerFinalMessage(path)).toBeUndefined();
    } finally { rmSync(path, { force: true }); }
  });

  test("is best-effort: an unreadable log yields undefined, not a throw", () => {
    expect(readWorkerFinalMessage("/nonexistent/run.log")).toBeUndefined();
  });

  test("survives a log truncated mid-line", () => {
    const path = log([{ type: "result", result: "kept" }, '{"type":"resu']);
    try {
      expect(readWorkerFinalMessage(path)).toBe("kept");
    } finally { rmSync(path, { force: true }); }
  });
});
