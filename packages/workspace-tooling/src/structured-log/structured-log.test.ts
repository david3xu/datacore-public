import { afterEach, describe, expect, test } from "bun:test";

import { createComponentLogger } from "./index";

describe("createComponentLogger", () => {
  const originalWrite = process.stderr.write.bind(process.stderr);
  const originalLevel = process.env.DATACORE_LOG_LEVEL;
  const originalFile = process.env.DATACORE_LOG_FILE;
  const originalLiteLlmKey = process.env.DATACORE_LITELLM_API_KEY;
  const originalRuntimeBearerToken = process.env.DATACORE_RUNTIME_BEARER_TOKEN;
  let lines: string[] = [];

  afterEach(() => {
    process.stderr.write = originalWrite;
    if (originalLevel === undefined) {
      delete process.env.DATACORE_LOG_LEVEL;
    } else {
      process.env.DATACORE_LOG_LEVEL = originalLevel;
    }
    if (originalFile === undefined) {
      delete process.env.DATACORE_LOG_FILE;
    } else {
      process.env.DATACORE_LOG_FILE = originalFile;
    }
    if (originalLiteLlmKey === undefined) {
      delete process.env.DATACORE_LITELLM_API_KEY;
    } else {
      process.env.DATACORE_LITELLM_API_KEY = originalLiteLlmKey;
    }
    if (originalRuntimeBearerToken === undefined) {
      delete process.env.DATACORE_RUNTIME_BEARER_TOKEN;
    } else {
      process.env.DATACORE_RUNTIME_BEARER_TOKEN = originalRuntimeBearerToken;
    }
    lines = [];
  });

  test("emits JSON with component field on stderr", () => {
    process.stderr.write = ((chunk: string | Uint8Array) => {
      lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    }) as typeof process.stderr.write;

    const log = createComponentLogger("test-component");
    log.info("hello_event", { detail: "x" });

    expect(lines.length).toBe(1);
    const parsed = JSON.parse(lines[0]!.trim()) as Record<string, unknown>;
    expect(parsed.level).toBe("info");
    expect(parsed.msg).toBe("hello_event");
    expect(parsed.component).toBe("test-component");
    expect(parsed.detail).toBe("x");
    expect(typeof parsed.ts).toBe("string");
  });

  test("redacts env secrets and sensitive fields from log context", () => {
    process.env.DATACORE_LITELLM_API_KEY = "litellm-secret-value";
    process.env.DATACORE_RUNTIME_BEARER_TOKEN = "runtime-bearer-value";
    process.stderr.write = ((chunk: string | Uint8Array) => {
      lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    }) as typeof process.stderr.write;

    const log = createComponentLogger("test-component");
    log.info("litellm-secret-value in message", {
      authorization: "Bearer abc",
      bearerToken: "runtime-bearer-value",
      nested: "litellm-secret-value",
      token_count: 42,
    });

    const serialized = lines[0]!.trim();
    expect(serialized).not.toContain("litellm-secret-value");
    expect(serialized).not.toContain("runtime-bearer-value");
    expect(serialized).toContain("<REDACTED-secret>");
    expect(JSON.parse(serialized).token_count).toBe(42);
  });
});
