import { describe, expect, test } from "bun:test";

import { loadHandoffConfig } from "../src/handoff-config.ts";

function fullEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD: "1000",
    DATACORE_AUTO_HANDOFF_JSONL_PATH: "/tmp/test.jsonl",
    DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS: "100",
    ...overrides,
  };
}

describe("loadHandoffConfig (env contract — no hardcoded defaults)", () => {
  test("happy path: all three vars present, types valid", () => {
    const cfg = loadHandoffConfig(fullEnv());
    expect(cfg.thresholdTokens).toBe(1000);
    expect(cfg.jsonlPath).toBe("/tmp/test.jsonl");
    expect(cfg.pollIntervalMs).toBe(100);
  });

  test("throws when DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD missing", () => {
    const env = fullEnv();
    delete env.DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD;
    expect(() => loadHandoffConfig(env)).toThrow(/DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD/);
  });

  test("throws when DATACORE_AUTO_HANDOFF_JSONL_PATH missing", () => {
    const env = fullEnv();
    delete env.DATACORE_AUTO_HANDOFF_JSONL_PATH;
    expect(() => loadHandoffConfig(env)).toThrow(/DATACORE_AUTO_HANDOFF_JSONL_PATH/);
  });

  test("throws when DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS missing", () => {
    const env = fullEnv();
    delete env.DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS;
    expect(() => loadHandoffConfig(env)).toThrow(/DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS/);
  });

  test("rejects threshold=0 (no-op orchestrator is a config bug, not a feature)", () => {
    expect(() => loadHandoffConfig(fullEnv({ DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD: "0" }))).toThrow(/positive integer/);
  });

  test("rejects negative threshold", () => {
    expect(() => loadHandoffConfig(fullEnv({ DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD: "-100" }))).toThrow(/positive integer/);
  });

  test("rejects float threshold", () => {
    expect(() => loadHandoffConfig(fullEnv({ DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD: "100.5" }))).toThrow(/positive integer/);
  });

  test("rejects non-numeric threshold", () => {
    expect(() => loadHandoffConfig(fullEnv({ DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD: "lots" }))).toThrow(/positive integer/);
  });

  test("rejects negative poll interval", () => {
    expect(() => loadHandoffConfig(fullEnv({ DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS: "-1" }))).toThrow(/positive integer/);
  });

  test("handoffOutputDir is optional — defaults to null when unset", () => {
    const cfg = loadHandoffConfig(fullEnv());
    expect(cfg.handoffOutputDir).toBeNull();
  });

  test("handoffOutputDir parses from env when set", () => {
    const cfg = loadHandoffConfig(fullEnv({ DATACORE_AUTO_HANDOFF_OUTPUT_DIR: "/var/handoffs" }));
    expect(cfg.handoffOutputDir).toBe("/var/handoffs");
  });

  test("empty handoffOutputDir env is treated as null", () => {
    const cfg = loadHandoffConfig(fullEnv({ DATACORE_AUTO_HANDOFF_OUTPUT_DIR: "" }));
    expect(cfg.handoffOutputDir).toBeNull();
  });
});

describe("loadHandoffConfig — statePath (P0-9)", () => {
  test("statePath is optional — defaults to null when env unset", () => {
    const cfg = loadHandoffConfig(fullEnv());
    expect(cfg.statePath).toBeNull();
  });

  test("statePath parses from env when set", () => {
    const cfg = loadHandoffConfig(fullEnv({ DATACORE_AUTO_HANDOFF_STATE_PATH: "/var/orch.json" }));
    expect(cfg.statePath).toBe("/var/orch.json");
  });

  test("empty statePath env is treated as null", () => {
    const cfg = loadHandoffConfig(fullEnv({ DATACORE_AUTO_HANDOFF_STATE_PATH: "" }));
    expect(cfg.statePath).toBeNull();
  });

  test("whitespace-only statePath env is treated as null (defensive)", () => {
    const cfg = loadHandoffConfig(fullEnv({ DATACORE_AUTO_HANDOFF_STATE_PATH: "   " }));
    expect(cfg.statePath).toBeNull();
  });
});
