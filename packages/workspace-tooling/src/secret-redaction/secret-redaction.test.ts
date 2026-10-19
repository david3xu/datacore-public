import { describe, expect, test } from "bun:test";

import {
  LOG_REDACTION_TAG,
  collectLogSecretsFromEnv,
  redactLiteralSecrets,
  redactLogValue,
  redactUrlQuerySecrets,
} from "./index.ts";

describe("secret-redaction", () => {
  test("collectLogSecretsFromEnv deduplicates values", () => {
    const secrets = collectLogSecretsFromEnv({
      DATACORE_LITELLM_API_KEY: "same",
      ANTHROPIC_API_KEY: "same",
      DATACORE_HTTP_API_KEY: "other",
      DATACORE_RUNTIME_BEARER_TOKEN: "runtime-bearer",
      WORKER_RUNTIME_TOKEN: "worker-runtime",
    });
    expect(secrets).toEqual(["same", "other", "runtime-bearer", "worker-runtime"]);
  });

  test("redactUrlQuerySecrets scrubs query credentials", () => {
    expect(redactUrlQuerySecrets("http://x/v1?api_key=sekret&model=m")).toBe(
      "http://x/v1?api_key=<REDACTED>&model=m",
    );
    expect(redactUrlQuerySecrets(
      "http://x/callback?access_token=access&refresh_token=refresh&client_secret=secret&model=m",
    )).toBe(
      "http://x/callback?access_token=<REDACTED>&refresh_token=<REDACTED>&client_secret=<REDACTED>&model=m",
    );
  });

  test("redactLiteralSecrets scrubs env values and bearer tokens", () => {
    const out = redactLiteralSecrets("Bearer abc123 and key sekret", ["sekret"]);
    expect(out).toContain(`Bearer ${LOG_REDACTION_TAG}`);
    expect(out).toContain(LOG_REDACTION_TAG);
    expect(out).not.toContain("sekret");
    expect(out).not.toContain("abc123");
  });

  test("redactLogValue masks sensitive field names and nested strings", () => {
    const redacted = redactLogValue(
      {
        authorization: "Bearer top-secret",
        nested: { api_key: "nested-key", ok: "Bearer nested" },
      },
      ["nested-key"],
    ) as Record<string, unknown>;
    expect(redacted.authorization).toBe(LOG_REDACTION_TAG);
    expect((redacted.nested as Record<string, unknown>).api_key).toBe(LOG_REDACTION_TAG);
    expect((redacted.nested as Record<string, unknown>).ok).toContain(LOG_REDACTION_TAG);
  });

  test("recognizes camel-case credential fields without masking token metrics", () => {
    expect(
      redactLogValue(
        {
          bearerToken: "bearer-value",
          providerApiKey: "provider-key",
          runtimeSecret: "runtime-secret",
          token_count: 128,
        },
        [],
      ),
    ).toEqual({
      bearerToken: LOG_REDACTION_TAG,
      providerApiKey: LOG_REDACTION_TAG,
      runtimeSecret: LOG_REDACTION_TAG,
      token_count: 128,
    });
  });
});
