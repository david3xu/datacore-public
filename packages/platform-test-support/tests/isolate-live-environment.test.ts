import { describe, expect, test } from "bun:test";

import {
  isolateFromLiveDeployments,
  LIVE_DEPLOYMENT_ENV_VARS,
} from "../src/isolate-live-environment.ts";

// 2026-09-24: bridge tests run from a shell aimed at the hosted Runtime sent
// real worker-fleet-state requests to production. The preload strips the
// variables that aim a process at a live deployment before tests load.
describe("test isolation from live deployments", () => {
  test("removes every variable that points at a live deployment", () => {
    const env: NodeJS.ProcessEnv = {
      DATACORE_RUNTIME_BEARER_TOKEN: "dc_live",
      DATACORE_RUNTIME_URL: "https://dcp2-runtime.example",
      DATACORE_TEST_DATABASE_URL: "postgres://localhost/test",
      PATH: "/usr/bin",
    };

    const removed = isolateFromLiveDeployments(env);

    expect(removed.sort()).toEqual(["DATACORE_RUNTIME_BEARER_TOKEN", "DATACORE_RUNTIME_URL"]);
    for (const name of LIVE_DEPLOYMENT_ENV_VARS) {
      expect(env[name]).toBeUndefined();
    }
    // Local test infrastructure is left alone.
    expect(env.DATACORE_TEST_DATABASE_URL).toBe("postgres://localhost/test");
    expect(env.PATH).toBe("/usr/bin");
  });

  test("a deliberate live run keeps its environment", () => {
    const env: NodeJS.ProcessEnv = {
      DATACORE_RUNTIME_URL: "https://dcp2-runtime.example",
      DATACORE_TEST_ALLOW_LIVE_ENV: "1",
    };

    expect(isolateFromLiveDeployments(env)).toEqual([]);
    expect(env.DATACORE_RUNTIME_URL).toBe("https://dcp2-runtime.example");
  });

  test("the preload already ran for this test process", () => {
    expect(process.env.DATACORE_RUNTIME_URL).toBeUndefined();
  });
});
