// Unit tests for P0-1 (product-readiness 2026-06-09) — the
// startOrchestrator helper that boots the auto-handoff orchestrator
// inside the bridge process.
//
// Coverage:
//   - off signal (DATACORE_AUTO_HANDOFF_JSONL_PATH unset) → returns null
//   - empty / whitespace JSONL path → returns null (defensive)
//   - on signal + complete env → returns a TailHandle
//   - on signal + missing required env (POLL_INTERVAL_MS) → throws
//   - on signal + missing required env (THRESHOLD) → throws
//   - returned handle is stoppable + done resolves cleanly

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startOrchestrator } from "../src/workers/handoff";

function partialEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  // Drain-timeout env is required by main() but startOrchestrator
  // doesn't consult it, so we leave it off here. The only envs that
  // matter are the DATACORE_AUTO_HANDOFF_* family.
  return {
    DATACORE_AUTO_HANDOFF_JSONL_PATH: "/tmp/never-read-in-tests.jsonl",
    DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD: "1000",
    DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS: "100",
    ...overrides,
  };
}

describe("startOrchestrator (P0-1 — bridge integration of auto-handoff orchestrator)", () => {
  test("off signal: DATACORE_AUTO_HANDOFF_JSONL_PATH unset → returns null", () => {
    const handle = startOrchestrator({});
    expect(handle).toBeNull();
  });

  test("off signal: empty JSONL path → returns null (defensive)", () => {
    const handle = startOrchestrator({ DATACORE_AUTO_HANDOFF_JSONL_PATH: "" });
    expect(handle).toBeNull();
  });

  test("off signal: whitespace JSONL path → returns null", () => {
    const handle = startOrchestrator({ DATACORE_AUTO_HANDOFF_JSONL_PATH: "   " });
    expect(handle).toBeNull();
  });

  test("on signal + complete env: returns a TailHandle with stop+done", async () => {
    const handle = startOrchestrator(partialEnv());
    expect(handle).not.toBeNull();
    expect(typeof handle!.stop).toBe("function");
    expect(handle!.done).toBeInstanceOf(Promise);
    handle!.stop();
    await handle!.done; // resolves cleanly
  });

  test("on signal + missing THRESHOLD → throws with clear remediation", () => {
    const env = partialEnv();
    delete env.DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD;
    expect(() => startOrchestrator(env)).toThrow(/DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD/);
  });

  test("on signal + missing POLL_INTERVAL_MS → throws", () => {
    const env = partialEnv();
    delete env.DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS;
    expect(() => startOrchestrator(env)).toThrow(/DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS/);
  });

  test("on signal + invalid THRESHOLD (zero) → throws (config layer enforces)", () => {
    const env = partialEnv({ DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD: "0" });
    expect(() => startOrchestrator(env)).toThrow(/positive integer/);
  });

  test("orchestrator handle stops cleanly when run against a real (empty) JSONL path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bridge-orch-p0-1-"));
    try {
      const handle = startOrchestrator(partialEnv({
        DATACORE_AUTO_HANDOFF_JSONL_PATH: join(dir, "u.jsonl"),
      }));
      expect(handle).not.toBeNull();
      // Allow one poll-cycle so the tail loop runs at least once
      await new Promise((r) => setTimeout(r, 10));
      handle!.stop();
      await handle!.done;
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("optional handoffOutputDir + statePath are threaded into the orchestrator config", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bridge-orch-p0-1-"));
    try {
      // Just verify the startOrchestrator path accepts these optional
      // envs without throwing — the orchestrator-side semantics are
      // covered by handoff-orchestrator.test.ts.
      const handle = startOrchestrator(partialEnv({
        DATACORE_AUTO_HANDOFF_JSONL_PATH: join(dir, "u.jsonl"),
        DATACORE_AUTO_HANDOFF_OUTPUT_DIR: join(dir, "handoffs"),
        DATACORE_AUTO_HANDOFF_STATE_PATH: join(dir, "state.json"),
      }));
      expect(handle).not.toBeNull();
      handle!.stop();
      await handle!.done;
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
