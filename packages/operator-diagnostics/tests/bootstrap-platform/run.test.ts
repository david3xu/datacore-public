import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { buildDockerComposeArgs } from "../../src/docker-compose.ts";
import {
  mergeEnvFileOverOperatorEnv,
  resolveBootstrapUrls,
  resolveRuntimeSourceDir,
} from "../../src/local-environment/bootstrap-config.ts";
import { resolveRuntimeBaseUrlFromEnv, stripTrailingSlashes } from "../../src/http/urls.ts";

describe("root .env merge over the operator environment", () => {
  test("a blank placeholder in .env does not erase a value the operator set", () => {
    // Regression, 2026-09-23: CI set DATACORE_COORDINATOR_AGENT_ID in the step
    // env, bootstrap wrote `DATACORE_COORDINATOR_AGENT_ID=` into .env, and the
    // blank line won -- so bootstrap reported the variable as missing.
    const merged = mergeEnvFileOverOperatorEnv(
      { DATACORE_COORDINATOR_AGENT_ID: "" },
      { DATACORE_COORDINATOR_AGENT_ID: "full-platform-ci-coordinator" },
    );
    expect(merged.DATACORE_COORDINATOR_AGENT_ID).toBe("full-platform-ci-coordinator");
  });

  test("a non-empty .env value still overrides the operator environment", () => {
    const merged = mergeEnvFileOverOperatorEnv({ DATACORE_HTTP_PORT: "53123" }, { DATACORE_HTTP_PORT: "43123" });
    expect(merged.DATACORE_HTTP_PORT).toBe("53123");
  });

  test("a blank .env value is kept when the operator did not set the key", () => {
    const merged = mergeEnvFileOverOperatorEnv({ DATACORE_RUNTIME_IMAGE: "" }, {});
    expect(merged.DATACORE_RUNTIME_IMAGE).toBe("");
  });
});

describe("bootstrap platform runner helpers", () => {
  test("normalizes base URLs and readiness endpoints", () => {
    expect(stripTrailingSlashes("http://127.0.0.1:43123///")).toBe("http://127.0.0.1:43123");
    expect(resolveRuntimeBaseUrlFromEnv({ DATACORE_RUNTIME_URL: "http://127.0.0.1:43123/mcp/" })).toBe("http://127.0.0.1:43123");
    expect(resolveRuntimeBaseUrlFromEnv({
      DATACORE_RUNTIME_URL: "http://primary.example/mcp/",
      DATACORE_HTTP_BASE_URL: "http://secondary.example",
      DATACORE_HTTP_PORT: "43123",
    })).toBe("http://primary.example");

    expect(resolveBootstrapUrls({
      DATACORE_RUNTIME_URL: "http://runtime.example/mcp/",
      DATACORE_COORDINATOR_URL: "http://coordinator.example/",
      DATACORE_GATEWAY_URL: "http://gateway.example/",
    })).toEqual({
      runtimeBaseUrl: "http://runtime.example",
      runtimeReadyUrl: "http://runtime.example/ready",
      coordinatorBaseUrl: "http://coordinator.example",
      coordinatorReadyUrl: "http://coordinator.example/ready",
      gatewayBaseUrl: "http://gateway.example",
      gatewayReadyUrl: "http://gateway.example/ready",
    });
  });

  test("resolves loopback endpoints from explicit ports and reports missing settings", () => {
    expect(resolveBootstrapUrls({
      DATACORE_HTTP_PORT: "43123",
      COORDINATOR_HTTP_PORT: "43124",
      GATEWAY_HTTP_PORT: "43125",
    })).toEqual({
      runtimeBaseUrl: "http://127.0.0.1:43123",
      runtimeReadyUrl: "http://127.0.0.1:43123/ready",
      coordinatorBaseUrl: "http://127.0.0.1:43124",
      coordinatorReadyUrl: "http://127.0.0.1:43124/ready",
      gatewayBaseUrl: "http://127.0.0.1:43125",
      gatewayReadyUrl: "http://127.0.0.1:43125/ready",
    });

    expect(() => resolveBootstrapUrls({})).toThrow(
      "DATACORE_RUNTIME_URL or DATACORE_HTTP_BASE_URL or DATACORE_HTTP_PORT must be set explicitly.",
    );
    expect(() => resolveBootstrapUrls({ DATACORE_RUNTIME_URL: "http://runtime.example" })).toThrow(
      "DATACORE_COORDINATOR_URL or COORDINATOR_HTTP_PORT must be set explicitly.",
    );
    expect(() => resolveBootstrapUrls({
      DATACORE_RUNTIME_URL: "http://runtime.example",
      DATACORE_COORDINATOR_URL: "http://coordinator.example",
    })).toThrow("DATACORE_GATEWAY_URL or GATEWAY_HTTP_PORT must be set explicitly.");
  });

  test("resolves runtime source paths relative to the platform root when present", () => {
    const rootDir = join(import.meta.dir, "../../../..");
    expect(resolveRuntimeSourceDir(rootDir, undefined)).toBe(join(rootDir, "services/runtime"));
    expect(resolveRuntimeSourceDir(rootDir, "")).toBe(join(rootDir, "services/runtime"));
    expect(resolveRuntimeSourceDir(rootDir, "services/runtime")).toBe(join(rootDir, "services/runtime"));
    expect(resolveRuntimeSourceDir(rootDir, "/opt/datacore-runtime")).toBe("/opt/datacore-runtime");
    expect(resolveRuntimeSourceDir(rootDir, "../external-runtime")).toBe("../external-runtime");
  });

  test("builds compose command variants without shell orchestration", () => {
    const rootDir = "/repo/datacore-platform";
    const exists = (command: string) => command === "docker";

    expect(buildDockerComposeArgs(rootDir, "datacore-platform", exists, true, ["up", "-d"])).toEqual([
      "docker",
      "compose",
      "-p",
      "datacore-platform",
      "up",
      "-d",
    ]);

    expect(buildDockerComposeArgs(rootDir, "datacore-platform", exists, false, ["ps", "-q", "runtime"])).toEqual([
      "docker",
      "run",
      "--rm",
      "--entrypoint",
      "/docker-compose",
      "-v",
      "/var/run/docker.sock:/var/run/docker.sock",
      "-v",
      "/repo:/workspace",
      "-w",
      "/workspace/datacore-platform",
      "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48",
      "-p",
      "datacore-platform",
      "ps",
      "-q",
      "runtime",
    ]);
  });
});
