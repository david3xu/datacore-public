import { describe, expect, test } from "bun:test";

import { loadConfig } from "../../src/config/index.ts";

const BASE_ENV = {
  DATACORE_COORDINATOR_AGENT_ID: "coordinator-config-test",
  DATACORE_COORDINATOR_PROJECT_SCOPE: "config-test",
  DATACORE_EXECUTOR_CONFIG_PATH: "/tmp/unused-executors.json",
  DATACORE_HTTP_PORT: "44110",
  DATACORE_RUNTIME_BEARER_TOKEN: "token",
  DATACORE_RUNTIME_URL: "http://127.0.0.1:1",
};

describe("DATACORE_TASK_LEASE_SECONDS", () => {
  test("defaults to 900 seconds and honors an explicit override", () => {
    expect(loadConfig({ ...BASE_ENV }).taskLeaseSeconds).toBe(900);
    expect(loadConfig({ ...BASE_ENV, DATACORE_TASK_LEASE_SECONDS: "1200" }).taskLeaseSeconds).toBe(1200);
  });
});
