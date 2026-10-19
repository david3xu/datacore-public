import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadConfig } from "../../src/config/index.js";
import { ConfigurationError } from "@datacore/runtime-client";

let currentTempDir: string | undefined;

afterEach(() => {
  if (currentTempDir) {
    rmSync(currentTempDir, { force: true, recursive: true });
    currentTempDir = undefined;
  }
});

function writePolicyFile(): string {
  currentTempDir = mkdtempSync(join(tmpdir(), "datacore-gateway-config-"));
  const policyPath = join(currentTempDir, "policy.json");
  writeFileSync(policyPath, JSON.stringify({ default_action: "deny", rules: [] }));
  return policyPath;
}

function baseEnv(): NodeJS.ProcessEnv {
  return {
    DATACORE_GATEWAY_AGENT_ID: "gateway@test",
    DATACORE_GATEWAY_POLICY_PATH: writePolicyFile(),
    DATACORE_RUNTIME_BEARER_TOKEN: "gateway-token",
    DATACORE_RUNTIME_URL: "http://runtime.internal:43123",
  };
}

describe("loadConfig", () => {
  it("defaults to the mock adapter when no provider env is set", () => {
    const config = loadConfig(baseEnv());

    expect(config.provider).toEqual({
      adapter: "mock",
    });
  });

  it("loads the openai-compatible provider settings", () => {
    const config = loadConfig({
      ...baseEnv(),
      DATACORE_GATEWAY_PROVIDER_ADAPTER: "openai-compatible",
      DATACORE_GATEWAY_PROVIDER_API_KEY: "provider-token",
      DATACORE_GATEWAY_PROVIDER_BASE_URL: "https://provider.example/v1/",
      DATACORE_GATEWAY_PROVIDER_REQUEST_PATH: "/chat/completions?api-version=2026-01-01",
      DATACORE_GATEWAY_PROVIDER_TIMEOUT_MS: "15000",
    });

    expect(config.provider).toEqual({
      adapter: "openai-compatible",
      apiKey: "provider-token",
      baseUrl: "https://provider.example/v1",
      requestPath: "/chat/completions?api-version=2026-01-01",
      timeoutMs: 15000,
    });
  });

  it("keeps the provider setting name in absolute URL validation errors", () => {
    expect(() =>
      loadConfig({
        ...baseEnv(),
        DATACORE_GATEWAY_PROVIDER_ADAPTER: "openai-compatible",
        DATACORE_GATEWAY_PROVIDER_API_KEY: "provider-token",
        DATACORE_GATEWAY_PROVIDER_BASE_URL: "ftp://provider.example/v1",
      }),
    ).toThrowError(
      new ConfigurationError("DATACORE_GATEWAY_PROVIDER_BASE_URL must use http or https."),
    );
  });

  it("rejects incomplete openai-compatible provider configuration", () => {
    expect(() =>
      loadConfig({
        ...baseEnv(),
        DATACORE_GATEWAY_PROVIDER_ADAPTER: "openai-compatible",
      }),
    ).toThrowError(
      new ConfigurationError("DATACORE_GATEWAY_PROVIDER_API_KEY is required."),
    );
  });

  it("requires an explicit gateway agent identity", () => {
    const env = baseEnv();
    delete env.DATACORE_GATEWAY_AGENT_ID;

    expect(() => loadConfig(env)).toThrowError(
      new ConfigurationError("DATACORE_GATEWAY_AGENT_ID is required."),
    );
  });

  it("accepts an inline operator-rendered policy document", () => {
    const env = baseEnv();
    delete env.DATACORE_GATEWAY_POLICY_PATH;
    env.DATACORE_GATEWAY_POLICY_JSON = JSON.stringify({
      default_action: "deny",
      rules: [{ agents: ["caller@test"], models: ["*"], providers: ["openai-compatible"], rule_id: "operator-caller" }],
    });

    const config = loadConfig(env);

    expect(config.policyJson).toBe(env.DATACORE_GATEWAY_POLICY_JSON);
    expect(config.policyPath).toBeUndefined();
  });

  it("requires exactly one gateway policy source", () => {
    const env = baseEnv();
    env.DATACORE_GATEWAY_POLICY_JSON = JSON.stringify({ default_action: "deny", rules: [] });

    expect(() => loadConfig(env)).toThrowError(
      new ConfigurationError("Set only one of DATACORE_GATEWAY_POLICY_JSON or DATACORE_GATEWAY_POLICY_PATH."),
    );
  });
});
