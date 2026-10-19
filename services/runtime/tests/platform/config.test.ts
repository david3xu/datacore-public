import { describe, expect, test } from "bun:test";

import { loadConfig } from "../../src/platform/config/index.ts";

const requiredEnvironment = {
  DATACORE_DATABASE_URL: "postgres://localhost/datacore_test",
  DATACORE_ENCRYPTION_KEY: "test-encryption-key",
  DATACORE_HTTP_API_KEY: "test-http-api-key",
};

describe("Runtime quality-gate configuration", () => {
  test("canary-era quality gates are disabled unless explicitly configured", () => {
    const config = loadConfig(requiredEnvironment);

    expect(config.taskEvidenceGateProjects).toEqual([]);
    expect(config.mcpSchemaAuditGateProjects).toEqual([]);
    expect(config.runtimeCurrentSourceGateProjects).toEqual([]);
  });

  test("explicit deployment scopes are preserved", () => {
    const config = loadConfig({
      ...requiredEnvironment,
      DATACORE_MCP_SCHEMA_AUDIT_GATE_PROJECTS: "*",
      DATACORE_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS: "azure-smoke",
      DATACORE_TASK_EVIDENCE_GATE_PROJECTS: "*",
    });

    expect(config.taskEvidenceGateProjects).toEqual(["*"]);
    expect(config.mcpSchemaAuditGateProjects).toEqual(["*"]);
    expect(config.runtimeCurrentSourceGateProjects).toEqual(["azure-smoke"]);
  });
});
