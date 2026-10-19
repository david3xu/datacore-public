import { afterEach, describe, expect, test } from "bun:test";

import { log } from "../../src/platform/logging/index.ts";

describe("Coordinator logging", () => {
  const originalWrite = process.stdout.write.bind(process.stdout);
  const originalRuntimeBearerToken = process.env.DATACORE_RUNTIME_BEARER_TOKEN;
  let lines: string[] = [];

  afterEach(() => {
    process.stdout.write = originalWrite;
    if (originalRuntimeBearerToken === undefined) {
      delete process.env.DATACORE_RUNTIME_BEARER_TOKEN;
    } else {
      process.env.DATACORE_RUNTIME_BEARER_TOKEN = originalRuntimeBearerToken;
    }
    lines = [];
  });

  test("redacts bearer values and credential-named fields before serialization", () => {
    process.env.DATACORE_RUNTIME_BEARER_TOKEN = "runtime-token-secret";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    }) as typeof process.stdout.write;

    log.warn("failed with Bearer inline-secret", {
      failure_detail: "raw runtime-token-secret",
      runtimeToken: "unrecognized-token-value",
      token_count: 12,
    });

    const serialized = lines[0]!.trim();
    const event = JSON.parse(serialized) as Record<string, unknown>;
    expect(serialized).not.toContain("runtime-token-secret");
    expect(serialized).not.toContain("unrecognized-token-value");
    expect(serialized).toContain("<REDACTED-secret>");
    expect(event.runtimeToken).toBe("<REDACTED-secret>");
    expect(event.token_count).toBe(12);
  });
});
