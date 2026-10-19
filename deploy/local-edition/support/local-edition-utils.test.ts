import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { azureEndpointHost, azureOpenAiBaseUrl, lookupAzureWorkerToken } from "./local-edition-utils";

describe("Local Edition utility helpers", () => {
  test("normalizes Azure endpoint host", () => {
    expect(azureEndpointHost("example.openai.azure.com/openai/responses")).toBe("https://example.openai.azure.com");
    expect(azureEndpointHost("https://example.openai.azure.com/openai")).toBe("https://example.openai.azure.com");
    expect(azureEndpointHost("https://example.openai.azure.com/responses/")).toBe("https://example.openai.azure.com");
  });

  test("normalizes Azure OpenAI base URL", () => {
    expect(azureOpenAiBaseUrl("example.openai.azure.com")).toBe("https://example.openai.azure.com/openai");
    expect(azureOpenAiBaseUrl("https://example.openai.azure.com/openai/responses")).toBe("https://example.openai.azure.com/openai");
  });

  test("looks up worker tokens by agent id", () => {
    const dir = join(tmpdir(), `datacore-local-utils-${crypto.randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    try {
      const registry = join(dir, "workers.json");
      writeFileSync(registry, JSON.stringify({ workers: [{ agent_id: "codex@a", token: " token-a " }] }), "utf8");
      expect(lookupAzureWorkerToken(registry, "codex@a")).toBe("token-a");
      expect(() => lookupAzureWorkerToken(registry, "missing")).toThrow("No token found");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
