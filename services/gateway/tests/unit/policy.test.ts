import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GatewayPolicyEngine, loadPolicyDocument } from "../../src/policy/service.js";

let currentTempDir: string | undefined;

afterEach(() => {
  if (currentTempDir) {
    rmSync(currentTempDir, { force: true, recursive: true });
    currentTempDir = undefined;
  }
});

function writePolicy(contents: string): string {
  currentTempDir = mkdtempSync(join(tmpdir(), "datacore-gateway-policy-"));
  const filePath = join(currentTempDir, "policy.json");
  writeFileSync(filePath, contents);
  return filePath;
}

describe("GatewayPolicyEngine", () => {
  it("allows matching provider and model rules", () => {
    const document = loadPolicyDocument(
      writePolicy(`{
  "default_action": "deny",
  "rules": [
    {
      "rule_id": "allow-agent-alpha",
      "agents": ["agent-alpha"],
      "providers": ["mock"],
      "models": ["mock-echo-v1"]
    }
  ]
}`),
    );

    const decision = new GatewayPolicyEngine(document).evaluate({
      effectiveAgentId: "agent-alpha",
      model: "mock-echo-v1",
      provider: "mock",
    });

    expect(decision).toEqual({
      decision: "allow",
      ruleId: "allow-agent-alpha",
    });
  });

  it("supports wildcard rules and denies by default", () => {
    const document = loadPolicyDocument(
      writePolicy(`{
  "default_action": "deny",
  "rules": [
    {
      "rule_id": "allow-mock-any-agent",
      "agents": ["*"],
      "providers": ["mock"],
      "models": ["*"]
    }
  ]
}`),
    );

    const engine = new GatewayPolicyEngine(document);
    expect(
      engine.evaluate({
        effectiveAgentId: "agent-beta",
        model: "model-x",
        provider: "mock",
      }),
    ).toEqual({
      decision: "allow",
      ruleId: "allow-mock-any-agent",
    });

    expect(
      engine.evaluate({
        effectiveAgentId: "agent-beta",
        model: "model-x",
        provider: "other",
      }),
    ).toEqual({
      decision: "deny",
      reason: "provider_model_not_allowed",
      ruleId: "default-deny",
    });
  });
});
