import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertGatewayDenial,
  assertGatewaySuccess,
  assertRuntimeEvents,
  prepareGatewayQuickstartEnv,
} from "../../proofs/quickstart-proof-helpers.ts";

let currentTempDir: string | undefined;

afterEach(() => {
  if (currentTempDir) {
    rmSync(currentTempDir, { force: true, recursive: true });
    currentTempDir = undefined;
  }
});

function tempDir(): string {
  currentTempDir = mkdtempSync(join(tmpdir(), "datacore-gateway-proof-"));
  return currentTempDir;
}

describe("Gateway quickstart proof helpers", () => {
  it("prepares the quickstart env file from the template and preserves other keys", async () => {
    const dir = tempDir();
    const template = join(dir, ".env.example");
    const envFile = join(dir, ".env");
    writeFileSync(template, "DATACORE_HTTP_PORT=1\nGATEWAY_HTTP_PORT=2\nOTHER=value\n", "utf8");

    await prepareGatewayQuickstartEnv({
      envFile,
      envTemplate: template,
      gatewayPort: "3001",
      providerPort: "3002",
      runtimePort: "3003",
    });

    expect(await readFile(envFile, "utf8")).toBe(
      "DATACORE_HTTP_PORT=3003\nGATEWAY_HTTP_PORT=3001\nOTHER=value\nPROVIDER_STUB_PORT=3002\n",
    );
  });

  it("accepts the allowed gateway response shape", () => {
    expect(() =>
      assertGatewaySuccess(
        {
          model: "gpt-4o-mini",
          output_text: "stub:gpt-4o-mini:hello",
          provider: "openai-compatible",
          request_id: "allow-1",
          usage: { total_tokens: 42 },
        },
        "allow-1",
      ),
    ).not.toThrow();
  });

  it("rejects denied gateway responses with the wrong status", () => {
    expect(() =>
      assertGatewayDenial(
        {
          error: { code: "policy_denied", request_id: "deny-1" },
        },
        "200",
        "deny-1",
      ),
    ).toThrow("Expected denied request to return 403");
  });

  it("requires the expected Runtime governance events", () => {
    expect(() =>
      assertRuntimeEvents(
        {
          events: [
            { type: "gateway_request_recorded", context: { request_id: "allow-1" } },
            { type: "gateway_usage_recorded", context: { request_id: "allow-1" } },
            { type: "gateway_request_recorded", context: { request_id: "deny-1" } },
            { type: "gateway_policy_denied", context: { request_id: "deny-1" } },
          ],
        },
        "allow-1",
        "deny-1",
      ),
    ).not.toThrow();
  });
});
