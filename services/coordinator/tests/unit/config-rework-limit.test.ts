import { describe, expect, test } from "bun:test";

import { DEFAULT_REWORK_ITERATION_LIMIT, loadConfig } from "../../src/config/index.ts";

// The minimum settings loadConfig needs (as in health.integration.test.ts).
const BASE_ENV = {
  DATACORE_COORDINATOR_AGENT_ID: "coordinator-config-test",
  DATACORE_COORDINATOR_PROJECT_SCOPE: "config-test",
  DATACORE_EXECUTOR_CONFIG_PATH: "/tmp/unused-executors.json",
  DATACORE_HTTP_PORT: "44110",
  DATACORE_RUNTIME_BEARER_TOKEN: "token",
  DATACORE_RUNTIME_URL: "http://127.0.0.1:1",
};

describe("DATACORE_REWORK_ITERATION_LIMIT", () => {
  // Regression (2026-09-25): unset used to mean no limit, so a reviewer that
  // kept requesting rework produced tasks forever.
  test("defaults to a finite limit of 3 when unset", () => {
    expect(DEFAULT_REWORK_ITERATION_LIMIT).toBe(3);
    expect(loadConfig({ ...BASE_ENV }).reworkIterationLimit).toBe(3);
  });

  test("can be raised or lowered, and refuses a non-positive value", () => {
    expect(loadConfig({ ...BASE_ENV, DATACORE_REWORK_ITERATION_LIMIT: "5" }).reworkIterationLimit).toBe(5);
    expect(() => loadConfig({ ...BASE_ENV, DATACORE_REWORK_ITERATION_LIMIT: "0" })).toThrow();
  });
});
