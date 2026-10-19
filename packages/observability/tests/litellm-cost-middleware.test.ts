import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  applyInjections,
  appendUsageRecordWithRotation,
  buildPromptCacheKey,
  checkIncomingAuth,
  computeCostCents,
  createConcurrencyGate,
  COST_MIDDLEWARE_PID_FILE_NAME,
  extractStablePrefix,
  extractUsageFromStream,
  hashStablePrefix,
  injectCacheControlBreakpoints,
  injectHandoffSummary,
  isReasoningCapableModel,
  loadConfig,
  loadPricingTableFromPath,
  middlewareHealthPayload,
  parseOptionalPositiveInt,
  parsePricingTable,
  PROMPT_CACHE_KEY_MAX_LENGTH,
  removeInjectedFields,
  removePidFile,
  rotatedPathFor,
  shouldRetryOn5xx,
  shouldRetryStrippingInjected,
  writePidFile,
} from "../src/litellm-cost-middleware";

/**
 * Builds a minimal valid config for tests, scrubbed of the env-fail-
 * fast machinery. Each test that needs to vary one knob clones this
 * and overrides the field of interest.
 */
function testConfig(overrides: Partial<Parameters<typeof applyInjections>[1]> = {}): Parameters<typeof applyInjections>[1] {
  return {
    listenPort: 44100,
    upstreamUrl: "http://127.0.0.1:44000/v1/messages",
    upstreamApiKey: "sk-test-master-key",
    promptCacheKeyPrefix: "datacore-platform",
    defaultMaxOutputTokens: 16000,
    defaultReasoningEffort: "low",
    enableCacheKey: true,
    enableMaxOutputTokens: true,
    enableReasoningEffort: true,
    enableRollbackRetry: true,
    // P1-7 (product-readiness 2026-06-09): default ON in tests so
    // applyInjections exercise covers the cache_control path by
    // default. Per-test overrides flip to false where needed
    // (e.g. testing the un-injected path).
    enableCacheControl: true,
    usageLogPath: null,
    upstreamTimeoutMs: 600_000,
    stateDir: null,
    pricingTable: null,
    // T7 (0.1.57): default off in tests so existing tests stay
    // deterministic and don't accidentally exercise the retry path.
    // The dedicated T7 describe block flips these on per-test.
    enable5xxRetry: false,
    retry5xxBackoffMs: 100,
    // P1-3-consumer (2026-06-10): default null in tests so existing
    // applyInjections tests stay focused on the legacy path. The
    // dedicated injectHandoffSummary describe block sets this per
    // test to an mkdtemp'd directory.
    handoffInputDir: null,
    maxConcurrentRequests: null,
    maxQueueDepth: null,
    ...overrides,
  };
}

describe("middlewareHealthPayload (P2-1 — structured health JSON)", () => {
  test("returns component identity and running=true", () => {
    expect(middlewareHealthPayload()).toEqual({
      component: "datacore-cost-middleware",
      running: true,
      service: "litellm-cost-middleware",
    });
  });
});

describe("createConcurrencyGate (P2-7 — resource limits)", () => {
  test("returns 503 when in-flight cap and queue are saturated", async () => {
    const gate = createConcurrencyGate(1, 0);
    let releaseFirst: (() => void) | null = null;
    const first = gate(async () => {
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      return new Response("ok");
    });
    await Promise.resolve();
    const second = await gate(async () => new Response("should-not-run"));
    expect(second.status).toBe(503);
    releaseFirst?.();
    await first;
  });
});

describe("loadConfig (env contract)", () => {
  test("fails fast when required env vars are missing", () => {
    expect(() => loadConfig({})).toThrow(/Missing required env var/);
  });

  test("P0-12 Phase 1: fails fast when DATACORE_LITELLM_BASE_URL is missing", () => {
    const env = {
      DATACORE_COST_MIDDLEWARE_PORT: "44100",
      DATACORE_LITELLM_UPSTREAM_URL: "http://127.0.0.1:44000",
      // DATACORE_LITELLM_BASE_URL deliberately omitted — must fail
      DATACORE_LITELLM_API_KEY: "k",
      DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore",
      DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
      DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
      DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
    };
    expect(() => loadConfig(env)).toThrow(/DATACORE_LITELLM_BASE_URL/);
  });

  test("P0-12 Phase 1: DATACORE_LITELLM_BASE_URL flows into config", () => {
    const env = {
      DATACORE_COST_MIDDLEWARE_PORT: "44100",
      DATACORE_LITELLM_UPSTREAM_URL: "http://127.0.0.1:44000/v1/messages",
      DATACORE_LITELLM_BASE_URL: "http://example-litellm:9000",
      DATACORE_LITELLM_API_KEY: "sk-test",
      DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore",
      DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
      DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
      DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
      DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS: "100",
    };
    const config = loadConfig(env);
    expect(config.litellmBaseUrl).toBe("http://example-litellm:9000");
  });

  test("fails fast when DATACORE_COST_MIDDLEWARE_PORT is not a positive integer", () => {
    const env = {
      DATACORE_COST_MIDDLEWARE_PORT: "0",
      DATACORE_LITELLM_UPSTREAM_URL: "http://127.0.0.1:44000",
      DATACORE_LITELLM_BASE_URL: "http://127.0.0.1:44000",
      DATACORE_LITELLM_API_KEY: "k",
      DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore",
      DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
      DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
      DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
    };
    expect(() => loadConfig(env)).toThrow(/positive integer/);
  });

  test("fails fast when DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS is missing (SSOT — no hardcoded default)", () => {
    const env = {
      DATACORE_COST_MIDDLEWARE_PORT: "44100",
      DATACORE_LITELLM_UPSTREAM_URL: "http://127.0.0.1:44000",
      DATACORE_LITELLM_BASE_URL: "http://127.0.0.1:44000",
      DATACORE_LITELLM_API_KEY: "k",
      DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore",
      DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
      DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
      // UPSTREAM_TIMEOUT_MS deliberately omitted — must fail
    };
    expect(() => loadConfig(env)).toThrow(/DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS/);
  });

  test("parses a fully-populated env into a typed config", () => {
    const env = {
      DATACORE_COST_MIDDLEWARE_PORT: "44100",
      DATACORE_LITELLM_UPSTREAM_URL: "http://127.0.0.1:44000/v1/messages",
      DATACORE_LITELLM_BASE_URL: "http://127.0.0.1:44000",
      DATACORE_LITELLM_API_KEY: "sk-test",
      DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore-platform",
      DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
      DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
      DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
      DATACORE_COST_MIDDLEWARE_STATE_DIR: "/tmp/datacore-cost-middleware-test",
      DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS: "250",
    };
    const cfg = loadConfig(env);
    expect(cfg.listenPort).toBe(44100);
    expect(cfg.defaultMaxOutputTokens).toBe(16000);
    expect(cfg.defaultReasoningEffort).toBe("low");
    expect(cfg.upstreamTimeoutMs).toBe(600000);
    expect(cfg.stateDir).toBe("/tmp/datacore-cost-middleware-test");
    // Feature flags default ON.
    expect(cfg.enableCacheKey).toBe(true);
    expect(cfg.enableMaxOutputTokens).toBe(true);
    expect(cfg.enableReasoningEffort).toBe(true);
    expect(cfg.enableRollbackRetry).toBe(true);
    expect(cfg.enable5xxRetry).toBe(true);
    expect(cfg.retry5xxBackoffMs).toBe(250);
    expect(cfg.usageLogPath).toBeNull();
  });

  test("feature flags opt out via '0' (not the empty string, not 'false')", () => {
    const env = {
      DATACORE_COST_MIDDLEWARE_PORT: "44100",
      DATACORE_LITELLM_UPSTREAM_URL: "u",
      DATACORE_LITELLM_BASE_URL: "http://127.0.0.1:44000",
      DATACORE_LITELLM_API_KEY: "k",
      DATACORE_PROMPT_CACHE_KEY_PREFIX: "p",
      DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "100",
      DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
      DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
      DATACORE_COST_MIDDLEWARE_ENABLE_CACHE_KEY: "0",
      DATACORE_COST_MIDDLEWARE_ENABLE_MAX_OUTPUT: "0",
      DATACORE_COST_MIDDLEWARE_ENABLE_REASONING_EFFORT: "0",
      DATACORE_COST_MIDDLEWARE_ENABLE_ROLLBACK_RETRY: "0",
      DATACORE_COST_MIDDLEWARE_ENABLE_5XX_RETRY: "0",
      DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS: "250",
    };
    const cfg = loadConfig(env);
    expect(cfg.enableCacheKey).toBe(false);
    expect(cfg.enableMaxOutputTokens).toBe(false);
    expect(cfg.enableReasoningEffort).toBe(false);
    expect(cfg.enableRollbackRetry).toBe(false);
    expect(cfg.enable5xxRetry).toBe(false);
  });
});

describe("extractStablePrefix (cache-key namespace boundary)", () => {
  test("includes system message and tools, excludes per-turn messages", () => {
    const prefix = extractStablePrefix({
      model: "azure-gpt-5.4",
      system: "You are a helpful coding assistant.",
      tools: [{ name: "bash", description: "Run shell" }],
      messages: [
        { role: "user", content: "do X" },
        { role: "assistant", content: "ok" },
        { role: "user", content: "now do Y" },
      ],
    });
    expect(prefix).toEqual({
      system: "You are a helpful coding assistant.",
      tools: [{ name: "bash", description: "Run shell" }],
    });
  });

  test("handles missing system and tools fields without throwing", () => {
    const prefix = extractStablePrefix({ model: "azure-gpt-5.4", messages: [] });
    expect(prefix).toEqual({ system: null, tools: null });
  });
});

describe("hashStablePrefix (deterministic + collision-resistant)", () => {
  test("identical prefixes produce identical hashes", () => {
    const a = hashStablePrefix({ system: "x", tools: null });
    const b = hashStablePrefix({ system: "x", tools: null });
    expect(a).toBe(b);
  });

  test("different prefixes produce different hashes", () => {
    const a = hashStablePrefix({ system: "x", tools: null });
    const b = hashStablePrefix({ system: "y", tools: null });
    expect(a).not.toBe(b);
  });

  test("hash is exactly 12 hex characters", () => {
    const h = hashStablePrefix({ system: "anything", tools: [{ name: "t" }] });
    expect(h).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("buildPromptCacheKey (length-bounded, canonical alias)", () => {
  test("composes prefix + canonical alias + hash with a separator", () => {
    const key = buildPromptCacheKey("datacore-platform", "azure-gpt-5.4", "abc123def456");
    expect(key).toBe("datacore-platform-azure-gpt-5.4-abc123def456");
  });

  test("truncates to PROMPT_CACHE_KEY_MAX_LENGTH characters", () => {
    const veryLongPrefix = "x".repeat(100);
    const key = buildPromptCacheKey(veryLongPrefix, "azure-gpt-5.4", "abc123def456");
    expect(key.length).toBe(PROMPT_CACHE_KEY_MAX_LENGTH);
  });

  test("PROMPT_CACHE_KEY_MAX_LENGTH matches Azure's documented cap of 64", () => {
    expect(PROMPT_CACHE_KEY_MAX_LENGTH).toBe(64);
  });
});

describe("isReasoningCapableModel (catalog-driven, no hardcoded prefix list)", () => {
  // Empirically determined against the deployed Azure endpoint on
  // 2026-08-11 (re-probed after the account's deployments changed —
  // see ai-worker-catalog.ts). Kimi-K2.6 accepts the `reasoning`
  // request field; gpt-5.6-sol returns a 400 "Unknown parameter:
  // 'reasoning'" regardless of inner shape, the same rejection the old
  // gpt-5.4 family gave pre-0.1.54. Pre-0.1.54 the middleware mistakenly
  // treated every catalog entry as reasoning-capable, causing every
  // non-reasoning-model request to roundtrip through T6 rollback (and
  // strip the T1 cache key co-injection).
  test("kimi is reasoning-capable", () => {
    expect(isReasoningCapableModel("azure-kimi-k2.6")).toBe(true);
  });

  test("the GPT deployment is NOT reasoning-capable (Azure rejects the field)", () => {
    expect(isReasoningCapableModel("azure-gpt-5.6-sol")).toBe(false);
  });

  test("unknown models return false (no accidental opt-in)", () => {
    expect(isReasoningCapableModel("claude-3-5-sonnet")).toBe(false);
    expect(isReasoningCapableModel("some-future-non-reasoning-model")).toBe(false);
    expect(isReasoningCapableModel("")).toBe(false);
  });

  test("deployment-name aliases canonicalize to reasoning capability", () => {
    // The middleware accepts both the Anthropic-protocol alias
    // (`azure-kimi-k2.6`) and the underlying deployment name
    // (`Kimi-K2.6`); both should canonicalize to the same capability
    // verdict.
    expect(isReasoningCapableModel("Kimi-K2.6")).toBe(true);
    expect(isReasoningCapableModel("gpt-5.6-sol")).toBe(false);
  });
});

describe("applyInjections (provenance-tracked, caller-overrides-respected)", () => {
  test("injects all three fields when caller provided none AND model is reasoning-capable", () => {
    // Use azure-kimi-k2.6 — the only catalog model empirically
    // confirmed to accept the `reasoning` field at the deployed Azure
    // endpoint as of 2026-06-08.
    const { mutated, injected } = applyInjections(
      { model: "azure-kimi-k2.6", system: "s", tools: [], messages: [] },
      testConfig(),
    );
    expect(injected).toEqual({
      prompt_cache_key: true,
      max_output_tokens: true,
      reasoning_effort: true,
      // P1-7-string (2026-06-10): system arrives here as a STRING.
      // Post-fix the injector converts it to a single-block array
      // form WITH the cache_control marker so Azure can engage the
      // prompt-prefix-cache. Tools is an empty array so no breakpoint
      // there. Both system flags fire (the conversion implies both).
      cache_control_system: true,
      cache_control_system_from_string: true,
      cache_control_tools: false,
      // P1-3-consumer (2026-06-10): no handoff input dir in test
      // config, so injectHandoffSummary returns false — applyInjections
      // initializes the field as false and the route-handler-side
      // injection never runs.
      handoff_summary: false,
    });
    expect(typeof mutated.prompt_cache_key).toBe("string");
    expect((mutated.prompt_cache_key as string).startsWith("datacore-platform-azure-kimi-k2.6-")).toBe(true);
    expect(mutated.max_tokens).toBe(16000);
    expect((mutated.reasoning as { effort: string }).effort).toBe("low");
  });

  test("gpt-5.4 family: injects cache_key + max_tokens but SKIPS reasoning.effort", () => {
    // Regression guard for the 0.1.54 fix. Pre-0.1.54 azure-gpt-5.4
    // got an unconditional reasoning.effort injection which Azure
    // rejected (400 "Unknown parameter: 'reasoning'"). T6's bounded
    // retry then rolled back ALL three injections, defeating the
    // cache key. Post-fix only the two safe injections fire and the
    // request never trips Azure's parameter validator.
    const { mutated, injected } = applyInjections(
      { model: "azure-gpt-5.4", system: "s", tools: [], messages: [] },
      testConfig(),
    );
    expect(injected).toEqual({
      prompt_cache_key: true,
      max_output_tokens: true,
      reasoning_effort: false,
      // P1-7-string (2026-06-10): system arrives as string → converts to
      // single-block array form with cache_control. Both system flags fire.
      cache_control_system: true,
      cache_control_system_from_string: true,
      cache_control_tools: false,
      // P1-3-consumer (2026-06-10): no handoff input dir in test config.
      handoff_summary: false,
    });
    expect(typeof mutated.prompt_cache_key).toBe("string");
    expect((mutated.prompt_cache_key as string).startsWith("datacore-platform-azure-gpt-5.4-")).toBe(true);
    expect(mutated.max_tokens).toBe(16000);
    // Critically: no `reasoning` field added to the outbound request.
    expect(mutated.reasoning).toBeUndefined();
  });

  test("caller-provided prompt_cache_key is preserved (no overwrite, no provenance)", () => {
    const { mutated, injected } = applyInjections(
      { model: "azure-gpt-5.4", prompt_cache_key: "caller-set-key", messages: [] },
      testConfig(),
    );
    expect(mutated.prompt_cache_key).toBe("caller-set-key");
    expect(injected.prompt_cache_key).toBe(false);
  });

  test("caller-provided max_tokens is preserved", () => {
    const { mutated, injected } = applyInjections(
      { model: "azure-gpt-5.4", max_tokens: 4000, messages: [] },
      testConfig(),
    );
    expect(mutated.max_tokens).toBe(4000);
    expect(injected.max_output_tokens).toBe(false);
  });

  test("caller-provided reasoning.effort is preserved (even on non-reasoning models)", () => {
    // The caller explicitly opted into reasoning; the middleware
    // does not second-guess their choice even if the underlying
    // model is not in the reasoning-capable set. Letting it through
    // surfaces the Azure 400 to the caller cleanly — that's
    // arguably the correct ergonomics for an explicit opt-in.
    const { mutated, injected } = applyInjections(
      { model: "azure-gpt-5.4", reasoning: { effort: "high" }, messages: [] },
      testConfig(),
    );
    expect((mutated.reasoning as { effort: string }).effort).toBe("high");
    expect(injected.reasoning_effort).toBe(false);
  });

  test("non-reasoning-capable model skips reasoning.effort injection", () => {
    const { mutated, injected } = applyInjections(
      { model: "claude-3-5-sonnet", messages: [] },
      testConfig(),
    );
    expect(mutated.reasoning).toBeUndefined();
    expect(injected.reasoning_effort).toBe(false);
  });

  test("disabling a feature flag prevents that specific injection", () => {
    // Use a reasoning-capable model so we can prove the flag (not
    // the capability gate) is what suppressed the injection.
    const { injected } = applyInjections(
      { model: "azure-kimi-k2.6", messages: [] },
      testConfig({ enableCacheKey: false }),
    );
    expect(injected.prompt_cache_key).toBe(false);
    expect(injected.max_output_tokens).toBe(true);
    expect(injected.reasoning_effort).toBe(true);
  });

  test("missing model field skips prompt_cache_key (we cannot namespace without it)", () => {
    const { injected } = applyInjections({ messages: [] }, testConfig());
    expect(injected.prompt_cache_key).toBe(false);
    // max_tokens still injected because it doesn't depend on model.
    expect(injected.max_output_tokens).toBe(true);
  });
});

describe("removeInjectedFields (surgical rollback, caller fields untouched)", () => {
  test("strips only fields the middleware injected", () => {
    const { mutated, injected } = applyInjections(
      { model: "azure-gpt-5.4", messages: [] },
      testConfig(),
    );
    const stripped = removeInjectedFields(mutated, injected);
    expect(stripped.prompt_cache_key).toBeUndefined();
    expect(stripped.max_tokens).toBeUndefined();
    expect(stripped.reasoning).toBeUndefined();
    expect(stripped.model).toBe("azure-gpt-5.4");
  });

  test("preserves caller-supplied prompt_cache_key on rollback", () => {
    const body = { model: "azure-gpt-5.4", prompt_cache_key: "caller-set", messages: [] };
    const { mutated, injected } = applyInjections(body, testConfig());
    const stripped = removeInjectedFields(mutated, injected);
    // We didn't inject prompt_cache_key (caller provided it), so we
    // must not strip it on rollback. Same logic for the other fields.
    expect(stripped.prompt_cache_key).toBe("caller-set");
  });

  test("preserves caller-supplied reasoning fields when only effort was injected", () => {
    // Must use a reasoning-capable model so the middleware actually
    // injects effort (post-0.1.54 gate). The caller's other reasoning
    // sub-fields (here summary_format) must survive surgical rollback.
    const body = {
      model: "azure-kimi-k2.6",
      reasoning: { summary_format: "concise" },
      messages: [],
    };
    const { mutated, injected } = applyInjections(body, testConfig());
    // We injected effort=low into reasoning; the caller's
    // reasoning.summary_format must survive rollback.
    expect(injected.reasoning_effort).toBe(true);
    const stripped = removeInjectedFields(mutated, injected);
    expect((stripped.reasoning as { summary_format: string }).summary_format).toBe("concise");
    expect((stripped.reasoning as { effort?: string }).effort).toBeUndefined();
  });
});

describe("shouldRetryStrippingInjected (retry decision predicate)", () => {
  const allInjected = { prompt_cache_key: true, max_output_tokens: true, reasoning_effort: true };
  const noneInjected = { prompt_cache_key: false, max_output_tokens: false, reasoning_effort: false };

  test("non-400 status never retries", () => {
    expect(shouldRetryStrippingInjected(500, "internal server error", allInjected)).toBe(false);
    expect(shouldRetryStrippingInjected(401, "unauthorized", allInjected)).toBe(false);
    expect(shouldRetryStrippingInjected(200, "ok", allInjected)).toBe(false);
  });

  test("400 with generic 'unknown parameter' triggers retry", () => {
    expect(
      shouldRetryStrippingInjected(400, '{"error":"Unknown parameter: prompt_cache_key"}', allInjected),
    ).toBe(true);
  });

  test("400 with unsupported_parameter triggers retry", () => {
    expect(shouldRetryStrippingInjected(400, "unsupported parameter detected", allInjected)).toBe(true);
  });

  test("400 with field name in body triggers retry only when we injected that field", () => {
    // We injected nothing -> nothing to roll back, no retry.
    expect(
      shouldRetryStrippingInjected(
        400,
        "prompt_cache_retention rejected",
        noneInjected,
      ),
    ).toBe(false);
  });

  test("400 unrelated to injected fields does not retry", () => {
    expect(
      shouldRetryStrippingInjected(400, "rate limit exceeded", allInjected),
    ).toBe(false);
    expect(
      shouldRetryStrippingInjected(400, "invalid model selected", allInjected),
    ).toBe(false);
  });
});

describe("end-to-end injection round-trip (apply + rollback symmetry)", () => {
  test("apply then rollback returns the original body unchanged", () => {
    const original: Record<string, unknown> = {
      model: "azure-gpt-5.4",
      system: "You are an assistant",
      tools: [{ name: "bash" }],
      messages: [{ role: "user", content: "hi" }],
    };
    const { mutated, injected } = applyInjections(original, testConfig());
    const rolledBack = removeInjectedFields(mutated, injected);
    expect(rolledBack).toEqual(original);
  });

  test("P1-7-string round-trip: apply converts string→array, rollback restores byte-identical string", () => {
    // The load-bearing case for claude-azure traffic. Caller sends
    // system as a string; after apply the body has system as a
    // single-block array with cache_control; after rollback the body
    // is byte-identical to what the caller sent (string form, no
    // cache_control anywhere, no array wrapper).
    const original: Record<string, unknown> = {
      model: "azure-gpt-5.4",
      system: "You are Claude, an AI assistant. Be helpful and honest.",
      messages: [{ role: "user", content: "what is 2+2" }],
    };
    const { mutated, injected } = applyInjections(original, testConfig());
    // Mid-flight: system is now a 1-block array with cache_control.
    expect(Array.isArray(mutated.system)).toBe(true);
    expect((mutated.system as Array<Record<string, unknown>>)[0]).toEqual({
      type: "text",
      text: "You are Claude, an AI assistant. Be helpful and honest.",
      cache_control: { type: "ephemeral" },
    });
    expect(injected.cache_control_system).toBe(true);
    expect(injected.cache_control_system_from_string).toBe(true);
    // Rollback: byte-identical to caller's original (string form).
    const rolledBack = removeInjectedFields(mutated, injected);
    expect(rolledBack).toEqual(original);
    expect(typeof rolledBack.system).toBe("string");
    expect(rolledBack.system).toBe("You are Claude, an AI assistant. Be helpful and honest.");
  });

  test("P1-7 round-trip with ARRAY-shaped system: rollback keeps array shape (not string)", () => {
    // Pre-P1-7-string callers that send array-shaped system MUST
    // continue to get array-shaped system back after rollback —
    // not accidentally converted to string. The system_from_string
    // flag guards against that confusion.
    const original: Record<string, unknown> = {
      model: "azure-gpt-5.4",
      system: [
        { type: "text", text: "preamble" },
        { type: "text", text: "details" },
      ],
      tools: [{ name: "bash" }, { name: "edit" }],
      messages: [{ role: "user", content: "hi" }],
    };
    const { mutated, injected } = applyInjections(original, testConfig());
    expect(injected.cache_control_system).toBe(true);
    expect(injected.cache_control_system_from_string).toBe(false); // critical
    const rolledBack = removeInjectedFields(mutated, injected);
    expect(rolledBack).toEqual(original);
    // Specifically: system stays an array, not flattened to string.
    expect(Array.isArray(rolledBack.system)).toBe(true);
  });
});

describe("injectHandoffSummary (P1-3-consumer — handoff round-trip from bridge)", () => {
  // Helper: writes a handoff file shaped like what the bridge orchestrator
  // produces (handoff-orchestrator.ts writeFileSync at line 531). The
  // producer writes the WHOLE HandoffTriggerEvent; the consumer only
  // reads the .summary field. Other fields are diagnostic.
  function writeHandoffFile(dir: string, wsid: string, summary: unknown): string {
    // Mirror the bridge's sanitization so we hit the exact same file path
    // the producer would have written.
    const safe = wsid.replace(/[^A-Za-z0-9._-]/g, "_");
    const filePath = join(dir, `${safe}.handoff.json`);
    writeFileSync(filePath, JSON.stringify({
      workerSessionId: wsid,
      cumulativeTokens: 120_000,
      thresholdTokens: 100_000,
      triggeredAt: 1_750_000_000_000,
      crossingRecord: {
        ts: "2026-06-10T00:00:00Z",
        request_id: `handoff-${wsid}`,
        worker_session_id: wsid,
        input_tokens: 30_000,
        output_tokens: 1_000,
      },
      summary,
    }, null, 2));
    return filePath;
  }

  test("dormant when handoffInputDir is null (no behavior change for existing installs)", () => {
    const body: Record<string, unknown> = { system: "original" };
    const result = injectHandoffSummary(body, "wsid-1", null, "anthropic");
    expect(result.injected).toBe(false);
    expect(body.system).toBe("original");
  });

  test("dormant when wsid is null/empty (no session to look up)", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      writeHandoffFile(dir, "wsid-1", "carried-over context");
      const body1: Record<string, unknown> = { system: "x" };
      expect(injectHandoffSummary(body1, null, dir, "anthropic").injected).toBe(false);
      expect(body1.system).toBe("x");
      const body2: Record<string, unknown> = { system: "x" };
      expect(injectHandoffSummary(body2, "", dir, "anthropic").injected).toBe(false);
      expect(body2.system).toBe("x");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("no file for this wsid → no-op, common case for non-handoff requests", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      const body: Record<string, unknown> = { system: "operator system" };
      const result = injectHandoffSummary(body, "fresh-wsid-no-file", dir, "anthropic");
      expect(result.injected).toBe(false);
      expect(body.system).toBe("operator system");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("structured_summary-only handoff injects formatted sections without narrative", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      const safe = "wsid-structured".replace(/[^A-Za-z0-9._-]/g, "_");
      const filePath = join(dir, `${safe}.handoff.json`);
      writeFileSync(filePath, JSON.stringify({
        workerSessionId: "wsid-structured",
        cumulativeTokens: 120_000,
        thresholdTokens: 100_000,
        triggeredAt: 1_750_000_000_000,
        crossingRecord: {
          ts: "2026-06-10T00:00:00Z",
          request_id: "handoff-wsid-structured",
          worker_session_id: "wsid-structured",
          input_tokens: 30_000,
          output_tokens: 1_000,
        },
        structured_summary: {
          decisions_made: [{ text: "Use warm_start", event_id: "dec-1" }],
          files_touched: [],
          open_questions: [],
          next_steps: [{ text: "Task in_progress: finish", event_id: "brief-1" }],
        },
      }, null, 2));
      const body: Record<string, unknown> = { system: "original" };
      const result = injectHandoffSummary(body, "wsid-structured", dir, "anthropic");
      expect(result.injected).toBe(true);
      const sys = body.system as Array<Record<string, unknown>>;
      expect(String(sys[0]?.text)).toContain("Structured handoff:");
      expect(String(sys[0]?.text)).toContain("Decisions made:");
      expect(String(sys[0]?.text)).toContain("Use warm_start (event dec-1)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("anthropic + string system → prepends as block array, renames file consumed", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      const filePath = writeHandoffFile(dir, "wsid-anthropic-str", "Previous session ended after refactoring auth.");
      const body: Record<string, unknown> = {
        model: "azure-gpt-5.4",
        system: "You are a coding assistant.",
        messages: [{ role: "user", content: "continue" }],
      };
      const result = injectHandoffSummary(body, "wsid-anthropic-str", dir, "anthropic");
      expect(result.injected).toBe(true);
      // system is now a 2-block array: summary first, original last.
      // P1-7's cache_control will land on the LAST (original) block.
      expect(Array.isArray(body.system)).toBe(true);
      const sys = body.system as Array<Record<string, unknown>>;
      expect(sys).toHaveLength(2);
      expect(sys[0]).toEqual({
        type: "text",
        text: "Previous session ended after refactoring auth.",
      });
      expect(sys[1]).toEqual({
        type: "text",
        text: "You are a coding assistant.",
      });
      // File renamed to .consumed (single-fire).
      expect(existsSync(filePath)).toBe(false);
      expect(existsSync(`${filePath}.consumed`)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("anthropic + array system → prepends new first block, keeps existing blocks", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      writeHandoffFile(dir, "wsid-arr", "Carry-over context here.");
      const body: Record<string, unknown> = {
        system: [
          { type: "text", text: "preamble" },
          { type: "text", text: "details" },
        ],
      };
      const result = injectHandoffSummary(body, "wsid-arr", dir, "anthropic");
      expect(result.injected).toBe(true);
      const sys = body.system as Array<Record<string, unknown>>;
      expect(sys).toHaveLength(3);
      expect(sys[0]).toEqual({ type: "text", text: "Carry-over context here." });
      expect(sys[1]).toEqual({ type: "text", text: "preamble" });
      expect(sys[2]).toEqual({ type: "text", text: "details" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("anthropic + undefined system → creates single-block array", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      writeHandoffFile(dir, "wsid-undef", "Fresh start context.");
      const body: Record<string, unknown> = { messages: [{ role: "user", content: "go" }] };
      const result = injectHandoffSummary(body, "wsid-undef", dir, "anthropic");
      expect(result.injected).toBe(true);
      expect(body.system).toEqual([{ type: "text", text: "Fresh start context." }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("openai + existing string instructions → prepends with double newline", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      writeHandoffFile(dir, "wsid-openai", "Resumed from prior task.");
      const body: Record<string, unknown> = {
        instructions: "You are an assistant.",
        input: [],
      };
      const result = injectHandoffSummary(body, "wsid-openai", dir, "openai");
      expect(result.injected).toBe(true);
      expect(body.instructions).toBe("Resumed from prior task.\n\nYou are an assistant.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("openai + undefined instructions → sets to summary directly", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      writeHandoffFile(dir, "wsid-openai-undef", "Standalone summary.");
      const body: Record<string, unknown> = { input: [] };
      const result = injectHandoffSummary(body, "wsid-openai-undef", dir, "openai");
      expect(result.injected).toBe(true);
      expect(body.instructions).toBe("Standalone summary.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("null summary → no inject, file NOT renamed (producer signal: no summary produced)", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      const filePath = writeHandoffFile(dir, "wsid-null", null);
      const body: Record<string, unknown> = { system: "x" };
      const result = injectHandoffSummary(body, "wsid-null", dir, "anthropic");
      expect(result.injected).toBe(false);
      expect(body.system).toBe("x");
      // File NOT renamed — producer may overwrite with a real summary
      // later if a deferred summarizer succeeds.
      expect(existsSync(filePath)).toBe(true);
      expect(existsSync(`${filePath}.consumed`)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("empty/whitespace summary → no inject, file NOT renamed", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      const filePath = writeHandoffFile(dir, "wsid-ws", "   \n\t  ");
      const body: Record<string, unknown> = { system: "x" };
      const result = injectHandoffSummary(body, "wsid-ws", dir, "anthropic");
      expect(result.injected).toBe(false);
      expect(body.system).toBe("x");
      expect(existsSync(filePath)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("malformed JSON → no inject, file NOT renamed (operator can fix)", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      const filePath = join(dir, "wsid-bad.handoff.json");
      writeFileSync(filePath, "{ this is not valid JSON");
      const body: Record<string, unknown> = { system: "x" };
      const result = injectHandoffSummary(body, "wsid-bad", dir, "anthropic");
      expect(result.injected).toBe(false);
      expect(body.system).toBe("x");
      // Preserve the corrupt file so the operator can investigate.
      expect(existsSync(filePath)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("single-fire: second call with same wsid no-ops (file already consumed)", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      writeHandoffFile(dir, "wsid-single", "One-shot summary.");
      // First call: injects + renames.
      const body1: Record<string, unknown> = { system: "x" };
      expect(injectHandoffSummary(body1, "wsid-single", dir, "anthropic").injected).toBe(true);
      // Second call: file is now <wsid>.handoff.json.consumed, not the
      // expected .handoff.json — so the consumer can't find it and
      // returns false. body2.system stays untouched.
      const body2: Record<string, unknown> = { system: "x" };
      expect(injectHandoffSummary(body2, "wsid-single", dir, "anthropic").injected).toBe(false);
      expect(body2.system).toBe("x");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("wsid path-traversal characters get sanitized (defense in depth)", () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-"));
    try {
      // The bridge writes with `[^A-Za-z0-9._-]` → `_` sanitization.
      // Period IS in the allowed set, only `/` (and other punctuation)
      // gets replaced. So `../../etc/passwd` sanitizes to
      // `.._.._etc_passwd` — still contains `..` segments but no
      // actual path separators, so `join(dir, sanitized)` resolves
      // to a single filename inside `dir` (no traversal).
      const evilWsid = "../../etc/passwd";
      const safe = ".._.._etc_passwd";
      writeFileSync(join(dir, `${safe}.handoff.json`), JSON.stringify({
        workerSessionId: evilWsid,
        cumulativeTokens: 120_000,
        thresholdTokens: 100_000,
        triggeredAt: 1_750_000_000_000,
        crossingRecord: { ts: "2026-06-10T00:00:00Z", request_id: "req-1" },
        summary: "Sanitized read worked.",
      }));
      const body: Record<string, unknown> = {};
      const result = injectHandoffSummary(body, evilWsid, dir, "anthropic");
      expect(result.injected).toBe(true);
      expect(body.system).toEqual([{ type: "text", text: "Sanitized read worked." }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pid file lifecycle (sidecar process management)", () => {
  test("writePidFile creates parent dir and writes current pid", () => {
    const tmp = mkdtempSync(join(tmpdir(), "cost-middleware-pid-"));
    try {
      const pidFile = writePidFile(tmp);
      expect(existsSync(pidFile)).toBe(true);
      const contents = readFileSync(pidFile, "utf8").trim();
      expect(Number(contents)).toBe(process.pid);
      expect(pidFile.endsWith(COST_MIDDLEWARE_PID_FILE_NAME)).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("writePidFile creates the state dir if it does not exist", () => {
    const tmp = mkdtempSync(join(tmpdir(), "cost-middleware-pid-"));
    const nested = join(tmp, "nested", "state");
    try {
      const pidFile = writePidFile(nested);
      expect(existsSync(nested)).toBe(true);
      expect(existsSync(pidFile)).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("removePidFile cleans up the file", () => {
    const tmp = mkdtempSync(join(tmpdir(), "cost-middleware-pid-"));
    try {
      const pidFile = writePidFile(tmp);
      expect(existsSync(pidFile)).toBe(true);
      removePidFile(pidFile);
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("removePidFile on a non-existent file does not throw", () => {
    const tmp = mkdtempSync(join(tmpdir(), "cost-middleware-pid-"));
    try {
      expect(() => removePidFile(join(tmp, "nonexistent.pid"))).not.toThrow();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// T4 full (0.1.55) — pricing table loader + cost annotation + non-stream JSON
// usage extraction
// ---------------------------------------------------------------------------

describe("parsePricingTable (strict structural validation)", () => {
  // The loader has to be strict because a silently wrong pricing
  // table produces silently wrong cost_cents — worse than null. Each
  // assertion below documents one specific defect that must fail.
  const validRaw = JSON.stringify({
    version: "2026-06-08",
    currency: "USD",
    models: {
      "azure-gpt-5.4": {
        input_per_million: 0.15,
        cached_input_per_million: 0.05,
        output_per_million: 0.6,
      },
    },
  });

  test("happy path: parses and returns a frozen table", () => {
    const table = parsePricingTable(validRaw);
    expect(table.version).toBe("2026-06-08");
    expect(table.currency).toBe("USD");
    expect(table.models["azure-gpt-5.4"].input_per_million).toBe(0.15);
    // Frozen — caller can't mutate the returned object out from under us.
    expect(Object.isFrozen(table)).toBe(true);
    expect(Object.isFrozen(table.models)).toBe(true);
  });

  test("rejects invalid JSON", () => {
    expect(() => parsePricingTable("not json {")).toThrow(/not valid JSON/);
  });

  test("rejects non-object root", () => {
    expect(() => parsePricingTable("[]")).toThrow(/root must be a JSON object/);
    expect(() => parsePricingTable("42")).toThrow(/root must be a JSON object/);
    expect(() => parsePricingTable("null")).toThrow(/root must be a JSON object/);
  });

  test("rejects missing or empty 'version'", () => {
    expect(() => parsePricingTable(JSON.stringify({ currency: "USD", models: {} }))).toThrow(/version/);
    expect(() => parsePricingTable(JSON.stringify({ version: "", currency: "USD", models: {} }))).toThrow(/version/);
  });

  test("rejects missing or empty 'currency'", () => {
    expect(() => parsePricingTable(JSON.stringify({ version: "v1", models: {} }))).toThrow(/currency/);
    expect(() => parsePricingTable(JSON.stringify({ version: "v1", currency: "   ", models: {} }))).toThrow(/currency/);
  });

  test("rejects models that is not an object", () => {
    expect(() => parsePricingTable(JSON.stringify({ version: "v1", currency: "USD", models: [] }))).toThrow(/models/);
    expect(() => parsePricingTable(JSON.stringify({ version: "v1", currency: "USD" }))).toThrow(/models/);
  });

  test("rejects a model entry that is not an object", () => {
    const raw = JSON.stringify({
      version: "v1",
      currency: "USD",
      models: { "azure-gpt-5.4": "not-an-object" },
    });
    expect(() => parsePricingTable(raw)).toThrow(/must be an object/);
  });

  test("rejects negative rates", () => {
    const raw = JSON.stringify({
      version: "v1",
      currency: "USD",
      models: {
        "azure-gpt-5.4": {
          input_per_million: -0.1,
          cached_input_per_million: 0,
          output_per_million: 0,
        },
      },
    });
    expect(() => parsePricingTable(raw)).toThrow(/non-negative finite number/);
  });

  test("rejects non-numeric rates", () => {
    const raw = JSON.stringify({
      version: "v1",
      currency: "USD",
      models: {
        "azure-gpt-5.4": {
          input_per_million: "0.15",
          cached_input_per_million: 0,
          output_per_million: 0,
        },
      },
    });
    expect(() => parsePricingTable(raw)).toThrow(/non-negative finite number/);
  });

  test("rejects missing per-rate fields", () => {
    const raw = JSON.stringify({
      version: "v1",
      currency: "USD",
      models: {
        "azure-gpt-5.4": {
          input_per_million: 0.15,
          // cached_input_per_million missing
          output_per_million: 0.6,
        },
      },
    });
    expect(() => parsePricingTable(raw)).toThrow(/cached_input_per_million/);
  });
});

describe("loadPricingTableFromPath (opt-in, fail-fast)", () => {
  test("returns null when path is null/undefined/empty (opt-out)", () => {
    expect(loadPricingTableFromPath(null)).toBeNull();
    expect(loadPricingTableFromPath(undefined)).toBeNull();
    expect(loadPricingTableFromPath("")).toBeNull();
    expect(loadPricingTableFromPath("   ")).toBeNull();
  });

  test("throws when path is set but file does not exist", () => {
    expect(() => loadPricingTableFromPath("/nonexistent/path/to/pricing.json")).toThrow(/does not exist/);
  });

  test("loads and parses a valid file", () => {
    const tmp = mkdtempSync(join(tmpdir(), "pricing-"));
    try {
      const path = join(tmp, "pricing.json");
      writeFileSync(
        path,
        JSON.stringify({
          version: "test-v1",
          currency: "USD",
          models: {
            "azure-gpt-5.4": {
              input_per_million: 0.15,
              cached_input_per_million: 0.05,
              output_per_million: 0.6,
            },
          },
        }),
        "utf8",
      );
      const table = loadPricingTableFromPath(path);
      expect(table?.version).toBe("test-v1");
      expect(table?.models["azure-gpt-5.4"].input_per_million).toBe(0.15);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("propagates parse errors from the file", () => {
    const tmp = mkdtempSync(join(tmpdir(), "pricing-"));
    try {
      const path = join(tmp, "pricing.json");
      writeFileSync(path, "not json{", "utf8");
      expect(() => loadPricingTableFromPath(path)).toThrow(/not valid JSON/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("computeCostCents (cached-input subtraction, opt-in)", () => {
  const table = parsePricingTable(JSON.stringify({
    version: "test-v1",
    currency: "USD",
    models: {
      "azure-gpt-5.4": {
        // Round numbers chosen so the worked examples below stay
        // legible and unit-conversion errors are obvious.
        input_per_million: 100,
        cached_input_per_million: 10,
        output_per_million: 200,
      },
    },
  }));

  test("returns null when table is null (opt-out path)", () => {
    expect(computeCostCents("azure-gpt-5.4", 1000, 0, 500, null)).toBeNull();
  });

  test("returns null when model is absent from the table", () => {
    expect(computeCostCents("anthropic-claude-sonnet", 1000, 0, 500, table)).toBeNull();
  });

  test("returns null when model alias is null", () => {
    expect(computeCostCents(null, 1000, 0, 500, table)).toBeNull();
  });

  test("returns null when token counts are unavailable", () => {
    expect(computeCostCents("azure-gpt-5.4", null, 0, 500, table)).toBeNull();
    expect(computeCostCents("azure-gpt-5.4", 1000, 0, null, table)).toBeNull();
  });

  test("computes a cold call (no cached tokens) with full input rate", () => {
    // 1_000_000 input * 100 + 0 cached + 500_000 output * 200
    //   = 100_000_000 + 100_000_000 = 200_000_000 dollars-micros
    //   / 1e6 (per-million normalization) = 200 dollars
    //   * 100 = 20_000 cents
    const result = computeCostCents("azure-gpt-5.4", 1_000_000, 0, 500_000, table);
    expect(result).toBe(20000);
  });

  test("computes a warm call (cached input replaces some non-cached at lower rate)", () => {
    // 1_000_000 input of which 800_000 cached:
    //   non_cached = 200_000 * 100  = 20_000_000
    //   cached     = 800_000 * 10   = 8_000_000
    //   output     = 500_000 * 200  = 100_000_000
    //   total     = 128_000_000 / 1e6 * 100 = 12_800 cents
    const result = computeCostCents("azure-gpt-5.4", 1_000_000, 800_000, 500_000, table);
    expect(result).toBe(12800);
  });

  test("treats null cached_tokens as zero (cold call)", () => {
    const cold = computeCostCents("azure-gpt-5.4", 1_000_000, null, 500_000, table);
    const explicit = computeCostCents("azure-gpt-5.4", 1_000_000, 0, 500_000, table);
    expect(cold).toBe(explicit);
  });

  test("clamps to zero non-cached when cached > input (defensive)", () => {
    // Pathological: caller reports more cached than input. Don't
    // produce a negative non-cached charge.
    const result = computeCostCents("azure-gpt-5.4", 1000, 5000, 500, table);
    // non_cached=0, cached=5000*10=50_000, output=500*200=100_000
    // total = 150_000 / 1e6 * 100 = 15 cents
    expect(result).toBe(15);
  });
});

describe("extractUsageFromStream (SSE vs JSON dispatch)", () => {
  function streamFrom(text: string): ReadableStream<Uint8Array> {
    const enc = new TextEncoder();
    return new ReadableStream({
      start(controller) {
        controller.enqueue(enc.encode(text));
        controller.close();
      },
    });
  }

  test("application/json: extracts usage from the parsed object", async () => {
    const body = JSON.stringify({
      id: "chatcmpl-xyz",
      type: "message",
      usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 },
    });
    const usage = await extractUsageFromStream(streamFrom(body), "application/json");
    expect(usage?.input_tokens).toBe(100);
    expect(usage?.output_tokens).toBe(50);
  });

  test("application/json with charset: extracts usage (case-insensitive content-type)", async () => {
    const body = JSON.stringify({ usage: { input_tokens: 42, output_tokens: 1 } });
    const usage = await extractUsageFromStream(streamFrom(body), "application/json; charset=utf-8");
    expect(usage?.input_tokens).toBe(42);
  });

  test("null Content-Type falls back to JSON parser (defensive)", async () => {
    const body = JSON.stringify({ usage: { input_tokens: 7, output_tokens: 3 } });
    const usage = await extractUsageFromStream(streamFrom(body), null);
    expect(usage?.input_tokens).toBe(7);
  });

  test("text/event-stream: dispatches to SSE scanner", async () => {
    // Anthropic-style SSE: usage delta frames at top level.
    const sse = [
      "event: message_start",
      'data: {"type":"message_start","message":{"usage":{"input_tokens":50,"output_tokens":0}}}',
      "",
      "event: message_delta",
      'data: {"type":"message_delta","usage":{"input_tokens":50,"output_tokens":12}}',
      "",
      "data: [DONE]",
      "",
    ].join("\n");
    const usage = await extractUsageFromStream(streamFrom(sse), "text/event-stream");
    // Last seen usage wins (incremental updates).
    expect(usage?.input_tokens).toBe(50);
    expect(usage?.output_tokens).toBe(12);
  });

  test("empty body returns null", async () => {
    const usage = await extractUsageFromStream(streamFrom(""), "application/json");
    expect(usage).toBeNull();
  });

  test("malformed JSON body returns null (does not throw — observability never blocks)", async () => {
    const usage = await extractUsageFromStream(streamFrom("not json {{"), "application/json");
    expect(usage).toBeNull();
  });

  test("JSON without a usage field returns null", async () => {
    const body = JSON.stringify({ id: "abc", type: "message", content: [] });
    const usage = await extractUsageFromStream(streamFrom(body), "application/json");
    expect(usage).toBeNull();
  });

  test("nested response.usage shape (some upstream proxies wrap)", async () => {
    const body = JSON.stringify({
      response: { usage: { input_tokens: 11, output_tokens: 2 } },
    });
    const usage = await extractUsageFromStream(streamFrom(body), "application/json");
    expect(usage?.input_tokens).toBe(11);
  });

  // P0-12 Phase 2 (product-readiness 2026-06-09): fixture-based tests
  // for /v1/responses streaming and non-streaming shapes. Locked in
  // from a live LiteLLM probe of POST /v1/responses against the same
  // production install operators run, so the extractor regression
  // would surface immediately if the shape drifts.

  test("P0-12 Phase 2 streaming SSE: typed /v1/responses events, usage from response.completed", async () => {
    // Captured from a live LiteLLM probe (azure-gpt-5.4-mini, model
    // returned 'STREAMOK'). Standard `data: <json>` lines, each event
    // typed via obj.type. The final response.completed has the usage
    // in obj.response.usage with input_tokens_details.cached_tokens
    // for cache attribution. Ends with `data: [DONE]`.
    const sse = [
      'data: {"type":"response.created","response":{"id":"resp_FIX","model":"azure-gpt-5.4-mini","status":"in_progress"},"sequence_number":0}',
      "",
      'data: {"type":"response.in_progress","response":{"id":"resp_FIX","status":"in_progress"},"sequence_number":1}',
      "",
      'data: {"type":"response.output_text.delta","item_id":"msg_FIX","delta":"STR","sequence_number":2}',
      "",
      'data: {"type":"response.output_text.delta","item_id":"msg_FIX","delta":"EAMOK","sequence_number":3}',
      "",
      'data: {"type":"response.output_text.done","item_id":"msg_FIX","text":"STREAMOK","sequence_number":4}',
      "",
      'data: {"type":"response.completed","response":{"id":"resp_FIX","model":"azure-gpt-5.4-mini","status":"completed","usage":{"input_tokens":11,"input_tokens_details":{"cached_tokens":0},"output_tokens":6,"output_tokens_details":{"reasoning_tokens":0},"total_tokens":17}},"sequence_number":5}',
      "",
      "data: [DONE]",
      "",
    ].join("\n");
    const usage = await extractUsageFromStream(streamFrom(sse), "text/event-stream");
    expect(usage?.input_tokens).toBe(11);
    expect(usage?.output_tokens).toBe(6);
    expect(usage?.total_tokens).toBe(17);
    // cached_tokens lives at input_tokens_details.cached_tokens on
    // /v1/responses (vs cache_read_input_tokens on /v1/messages).
    // Whichever the consumer reads via the (input_tokens_details ??
    // cache_read_input_tokens) fallback gets the right value.
    const cached = (usage?.input_tokens_details as Record<string, unknown> | undefined)?.cached_tokens;
    expect(cached).toBe(0);
  });

  test("P0-12 Phase 2 non-streaming JSON: /v1/responses whole-body shape", async () => {
    // The same payload shape Azure returns when stream=false. Used
    // by the synchronous code path in handleResponses when LiteLLM
    // returns Content-Type: application/json (instead of SSE).
    const body = JSON.stringify({
      id: "resp_FIX",
      created_at: 1780997667,
      model: "azure-gpt-5.4-mini",
      status: "completed",
      output: [
        {
          id: "msg_FIX",
          type: "message",
          status: "completed",
          content: [{ type: "output_text", text: "PHASE1OK" }],
          role: "assistant",
        },
      ],
      usage: {
        input_tokens: 14,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens: 8,
        output_tokens_details: { reasoning_tokens: 0 },
        total_tokens: 22,
      },
    });
    const usage = await extractUsageFromStream(streamFrom(body), "application/json");
    expect(usage?.input_tokens).toBe(14);
    expect(usage?.output_tokens).toBe(8);
    expect(usage?.total_tokens).toBe(22);
  });

  test("P0-12 Phase 2 streaming: ignores earlier events with no usage, picks last response.completed", async () => {
    // The extractor scans the whole stream and returns the last
    // usage object seen. Earlier events (response.created,
    // in_progress, deltas) carry response.usage=undefined; only
    // response.completed carries the populated usage object.
    const sse = [
      'data: {"type":"response.created","response":{"id":"r1"}}',
      "",
      'data: {"type":"response.in_progress","response":{"id":"r1"}}',
      "",
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":100,"output_tokens":50,"total_tokens":150}}}',
      "",
      "data: [DONE]",
      "",
    ].join("\n");
    const usage = await extractUsageFromStream(streamFrom(sse), "text/event-stream");
    expect(usage?.input_tokens).toBe(100);
    expect(usage?.output_tokens).toBe(50);
  });
});

// ───────────────────────────────────────────────────────────────────
// P0-12 Phase 3 — isResponsesPath path matcher
// ───────────────────────────────────────────────────────────────────
import { extractWorkerSessionId, isResponsesPath } from "../src/litellm-cost-middleware";

describe("isResponsesPath (P0-12 Phase 3 — accept codex/copilot URL variants)", () => {
  test("accepts /v1/responses (LiteLLM/OpenAI canonical)", () => {
    expect(isResponsesPath("/v1/responses")).toBe(true);
  });

  test("accepts /openai/v1/responses (Azure OpenAI v1 GA API)", () => {
    expect(isResponsesPath("/openai/v1/responses")).toBe(true);
  });

  test("accepts /openai/deployments/<name>/responses (Azure legacy deployment-based)", () => {
    expect(isResponsesPath("/openai/deployments/gpt-5.4-mini/responses")).toBe(true);
    expect(isResponsesPath("/openai/deployments/my-custom-deployment-name/responses")).toBe(true);
    // Deployment names may include hyphens and digits
    expect(isResponsesPath("/openai/deployments/gpt-5-4-pro-2026-03/responses")).toBe(true);
  });

  test("P0-12 Phase 3b-copilot: accepts /openai/ws/<sid>/v1/responses", () => {
    expect(isResponsesPath("/openai/ws/ws-codex-123abc/v1/responses")).toBe(true);
  });

  test("P0-12 Phase 3b-copilot: accepts /openai/ws/<sid>/deployments/<name>/responses", () => {
    // The actual path copilot emits when COPILOT_PROVIDER_BASE_URL ends
    // in /openai/ws/<sid> and the Azure-versioned client appends the
    // /deployments/<name>/responses suffix.
    expect(
      isResponsesPath("/openai/ws/ws-copilot-456def/deployments/gpt-5.4-mini/responses"),
    ).toBe(true);
  });

  test("GitHub Copilot CLI >=1.0.62: accepts /openai/responses (azure BYOK Responses client, model in body)", () => {
    // copilot's azure provider posts the Responses call to <base>/responses
    // (model in body), not /deployments/<dep>/responses. base_url=<mw>/openai
    // yields exactly /openai/responses. (codex uses /openai/v1/responses;
    // the two CLIs differ, so the middleware accepts both.)
    expect(isResponsesPath("/openai/responses")).toBe(true);
  });

  test("GitHub Copilot CLI >=1.0.62: accepts /openai/ws/<sid>/responses (bridge-dispatched)", () => {
    expect(isResponsesPath("/openai/ws/ws-copilot-789ghi/responses")).toBe(true);
  });

  test("rejects over-matching variants of the bare /openai/responses path", () => {
    expect(isResponsesPath("/openai/responses/foo")).toBe(false);
    expect(isResponsesPath("/openai/ws//responses")).toBe(false);
    expect(isResponsesPath("/openai/ws/sid/responses/foo")).toBe(false);
  });

  test("P0-12 Phase 3b-copilot: rejects empty worker session id segment", () => {
    expect(isResponsesPath("/openai/ws//v1/responses")).toBe(false);
    expect(isResponsesPath("/openai/ws//deployments/x/responses")).toBe(false);
  });

  test("P0-12 Phase 3b-copilot: rejects empty deployment after worker session id", () => {
    expect(isResponsesPath("/openai/ws/wsid//responses")).toBe(false);
  });

  test("rejects empty deployment name", () => {
    expect(isResponsesPath("/openai/deployments//responses")).toBe(false);
  });

  test("rejects paths missing the trailing /responses segment", () => {
    expect(isResponsesPath("/openai/deployments/x")).toBe(false);
    expect(isResponsesPath("/openai/v1")).toBe(false);
    expect(isResponsesPath("/v1")).toBe(false);
  });

  test("rejects paths with extra segments after /responses", () => {
    expect(isResponsesPath("/v1/responses/foo")).toBe(false);
    expect(isResponsesPath("/openai/v1/responses/abc")).toBe(false);
    expect(isResponsesPath("/openai/deployments/x/responses/123")).toBe(false);
    expect(isResponsesPath("/openai/ws/sid/v1/responses/foo")).toBe(false);
  });

  test("rejects unrelated paths that contain 'responses' substring", () => {
    expect(isResponsesPath("/responses")).toBe(false);
    expect(isResponsesPath("/foo/responses")).toBe(false);
    expect(isResponsesPath("/some/responses/path")).toBe(false);
  });

  test("rejects /v1/messages (it routes to handleMessages, not handleResponses)", () => {
    expect(isResponsesPath("/v1/messages")).toBe(false);
  });

  test("rejects /healthz", () => {
    expect(isResponsesPath("/healthz")).toBe(false);
  });

  test("rejects empty + root paths", () => {
    expect(isResponsesPath("")).toBe(false);
    expect(isResponsesPath("/")).toBe(false);
  });
});

describe("extractWorkerSessionId (P0-12 Phase 3b — header + URL-path canonical)", () => {
  function reqWith({
    url = "http://127.0.0.1:44100/v1/responses",
    header = null as string | null,
  } = {}): Request {
    const headers = new Headers();
    if (header !== null) headers.set("x-datacore-worker-session-id", header);
    return new Request(url, { method: "POST", headers, body: "{}" });
  }

  test("header path: returns the trimmed header value", () => {
    expect(extractWorkerSessionId(reqWith({ header: "ws-codex-abc" }))).toBe("ws-codex-abc");
  });

  test("header path: trims surrounding whitespace", () => {
    expect(extractWorkerSessionId(reqWith({ header: "   ws-trim-1   " }))).toBe("ws-trim-1");
  });

  test("header path: empty/whitespace-only header falls through to URL", () => {
    // Both empty header and pure-whitespace must NOT short-circuit; the
    // URL-path fallback is the lifeline for header-less wrappers.
    expect(
      extractWorkerSessionId(
        reqWith({
          url: "http://127.0.0.1:44100/openai/ws/ws-fallback/v1/responses",
          header: "",
        }),
      ),
    ).toBe("ws-fallback");
    expect(
      extractWorkerSessionId(
        reqWith({
          url: "http://127.0.0.1:44100/openai/ws/ws-fallback/v1/responses",
          header: "   ",
        }),
      ),
    ).toBe("ws-fallback");
  });

  test("URL path: extracts from /openai/ws/<sid>/v1/responses", () => {
    expect(
      extractWorkerSessionId(
        reqWith({ url: "http://127.0.0.1:44100/openai/ws/ws-copilot-xyz/v1/responses" }),
      ),
    ).toBe("ws-copilot-xyz");
  });

  test("URL path: extracts from /openai/ws/<sid>/deployments/<dep>/responses", () => {
    expect(
      extractWorkerSessionId(
        reqWith({
          url: "http://127.0.0.1:44100/openai/ws/ws-copilot-789/deployments/gpt-5.4-mini/responses?api-version=2025-08-01-preview",
        }),
      ),
    ).toBe("ws-copilot-789");
  });

  test("header takes precedence over URL path when both are present", () => {
    expect(
      extractWorkerSessionId(
        reqWith({
          url: "http://127.0.0.1:44100/openai/ws/ws-from-url/v1/responses",
          header: "ws-from-header",
        }),
      ),
    ).toBe("ws-from-header");
  });

  test("returns null when neither header nor URL match", () => {
    expect(extractWorkerSessionId(reqWith({ url: "http://127.0.0.1:44100/v1/messages" }))).toBeNull();
  });

  test("returns null on URL without /openai/ws/ prefix", () => {
    expect(extractWorkerSessionId(reqWith({ url: "http://127.0.0.1:44100/openai/v1/responses" }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// T7 full (0.1.57) — single-shot 5xx retry predicate + control-flow
// integration tests. The predicate is the pure half (unit-testable).
// The control flow is exercised at HTTP integration level by spinning
// up Bun.serve mocks; we keep that at the predicate + record-shape
// level here and verify end-to-end via the live install probe.
// ---------------------------------------------------------------------------

describe("shouldRetryOn5xx (T7 retry predicate)", () => {
  test("retries on 502 Bad Gateway", () => {
    expect(shouldRetryOn5xx(502)).toBe(true);
  });

  test("retries on 503 Service Unavailable", () => {
    expect(shouldRetryOn5xx(503)).toBe(true);
  });

  test("retries on 504 Gateway Timeout", () => {
    expect(shouldRetryOn5xx(504)).toBe(true);
  });

  test("does NOT retry on 500 Internal Server Error (usually deterministic)", () => {
    // 500 is excluded because it typically signals an application
    // bug or a malformed-but-syntactically-valid request that a
    // retry would only amplify. Operators who want 500 retry can
    // patch the predicate; the default protects against retry
    // amplification.
    expect(shouldRetryOn5xx(500)).toBe(false);
  });

  test("does NOT retry on 501 Not Implemented (deterministic)", () => {
    expect(shouldRetryOn5xx(501)).toBe(false);
  });

  test("does NOT retry on 505/506/507/508/510/511 (non-transient 5xx)", () => {
    // Only the proxy/transient tier (502/503/504) is retried. The
    // less-common 5xx codes signal protocol-level issues that
    // retry cannot resolve.
    for (const status of [505, 506, 507, 508, 510, 511]) {
      expect(shouldRetryOn5xx(status)).toBe(false);
    }
  });

  test("does NOT retry on success or 4xx (sanity)", () => {
    for (const status of [200, 201, 204, 400, 401, 403, 404, 429]) {
      expect(shouldRetryOn5xx(status)).toBe(false);
    }
  });

  test("does NOT retry on bogus or zero status codes", () => {
    // Defensive: if some upstream emits status=0 (the fetch-failed
    // sentinel some clients use) we don't want to retry that path
    // — the failure has already been handled by the catch block.
    expect(shouldRetryOn5xx(0)).toBe(false);
    expect(shouldRetryOn5xx(-1)).toBe(false);
    expect(shouldRetryOn5xx(999)).toBe(false);
  });
});

describe("5xx retry + rollback retry interaction (control-flow independence)", () => {
  // The 5xx retry runs BEFORE the T6 rollback retry. They're
  // independent — a single call could hit both: 5xx triggers a
  // re-send, the re-send's response is a T6-pattern 400, T6 then
  // rolls back the injected fields and re-sends a third time.
  // These tests assert the predicate semantics that drive that
  // branching; the full three-leg path is covered by the live
  // probe documented in RELEASES/0.1.57.md.

  test("predicates are orthogonal: 503 doesn't match T6 pattern, 400 doesn't match 5xx", () => {
    expect(shouldRetryOn5xx(503)).toBe(true);
    expect(shouldRetryStrippingInjected(503, "{}", {
      prompt_cache_key: true,
      max_output_tokens: false,
      reasoning_effort: false,
    })).toBe(false);

    expect(shouldRetryOn5xx(400)).toBe(false);
    // 400 with the right body shape DOES match T6 — different surface.
    expect(shouldRetryStrippingInjected(400, "Unknown parameter: 'prompt_cache_key'", {
      prompt_cache_key: true,
      max_output_tokens: false,
      reasoning_effort: false,
    })).toBe(true);
  });

  test("disabled flag short-circuits the predicate at the call site (config gate, not predicate)", () => {
    // shouldRetryOn5xx is pure data → it always returns true for
    // 502/503/504. The control flow gates on `config.enable5xxRetry
    // && shouldRetryOn5xx(...)`. Tests of the gate live at the
    // integration level; here we just confirm the predicate has no
    // side-channel dependency on config.
    expect(shouldRetryOn5xx(502)).toBe(true);
    expect(shouldRetryOn5xx(502)).toBe(true); // idempotent
  });
});


// ───────────────────────────────────────────────────────────────────
// P0-8 — Incoming endpoint auth (added 2026-06-09 after audit)
// ───────────────────────────────────────────────────────────────────

describe("loadConfig — incomingAuthToken (P0-8)", () => {
  // Reuses the full-env builder pattern from the existing happy-path
  // loadConfig test. We need every required env populated to reach
  // the optional token assertion without tripping the fail-fast.
  function fullEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
    return {
      DATACORE_COST_MIDDLEWARE_PORT: "44100",
      DATACORE_LITELLM_UPSTREAM_URL: "http://127.0.0.1:44000/v1/messages",
      DATACORE_LITELLM_BASE_URL: "http://127.0.0.1:44000",
      DATACORE_LITELLM_API_KEY: "test-api-key",
      DATACORE_PROMPT_CACHE_KEY_PREFIX: "test-prefix",
      DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "1024",
      DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
      DATACORE_COST_MIDDLEWARE_ENABLE_CACHE_KEY: "1",
      DATACORE_COST_MIDDLEWARE_ENABLE_MAX_OUTPUT: "1",
      DATACORE_COST_MIDDLEWARE_ENABLE_REASONING_EFFORT: "1",
      DATACORE_COST_MIDDLEWARE_ENABLE_ROLLBACK_RETRY: "1",
      DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
      DATACORE_COST_MIDDLEWARE_ENABLE_5XX_RETRY: "1",
      DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS: "250",
      ...overrides,
    };
  }

  test("incomingAuthToken defaults to null when env unset (backwards compat)", () => {
    const cfg = loadConfig(fullEnv());
    expect(cfg.incomingAuthToken).toBeNull();
  });

  test("incomingAuthToken parses from env when set", () => {
    const cfg = loadConfig(fullEnv({ DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN: "s3cret" }));
    expect(cfg.incomingAuthToken).toBe("s3cret");
  });

  test("empty incomingAuthToken env is treated as null (defensive)", () => {
    const cfg = loadConfig(fullEnv({ DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN: "" }));
    expect(cfg.incomingAuthToken).toBeNull();
  });

  test("whitespace-only incomingAuthToken env is treated as null", () => {
    const cfg = loadConfig(fullEnv({ DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN: "   " }));
    expect(cfg.incomingAuthToken).toBeNull();
  });

  test("incomingAuthToken is trimmed (leading/trailing whitespace)", () => {
    const cfg = loadConfig(fullEnv({ DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN: "  abc123  " }));
    expect(cfg.incomingAuthToken).toBe("abc123");
  });
});

describe("checkIncomingAuth (P0-8 — request gate)", () => {
  test("returns null when incomingAuthToken is null (auth disabled — open)", () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", { method: "POST" });
    expect(checkIncomingAuth(req, { incomingAuthToken: null })).toBeNull();
  });

  test("returns null when correct Bearer token provided", () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", {
      method: "POST",
      headers: { authorization: "Bearer s3cret" },
    });
    expect(checkIncomingAuth(req, { incomingAuthToken: "s3cret" })).toBeNull();
  });

  test("returns 401 when Authorization header is missing", async () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", { method: "POST" });
    const res = checkIncomingAuth(req, { incomingAuthToken: "s3cret" });
    expect(res).not.toBeNull();
    expect(res!.status).toBe(401);
  });

  test("returns 401 when token does not match", async () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", {
      method: "POST",
      headers: { authorization: "Bearer wrong" },
    });
    const res = checkIncomingAuth(req, { incomingAuthToken: "s3cret" });
    expect(res).not.toBeNull();
    expect(res!.status).toBe(401);
  });

  test("returns 401 when scheme is wrong (Basic instead of Bearer)", async () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", {
      method: "POST",
      headers: { authorization: "Basic s3cret" },
    });
    const res = checkIncomingAuth(req, { incomingAuthToken: "s3cret" });
    expect(res).not.toBeNull();
    expect(res!.status).toBe(401);
  });

  test("rejects token without Bearer prefix (raw token in header)", async () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", {
      method: "POST",
      headers: { authorization: "s3cret" },
    });
    const res = checkIncomingAuth(req, { incomingAuthToken: "s3cret" });
    expect(res).not.toBeNull();
    expect(res!.status).toBe(401);
  });

  test("401 response carries WWW-Authenticate header per HTTP spec", async () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", { method: "POST" });
    const res = checkIncomingAuth(req, { incomingAuthToken: "s3cret" });
    expect(res!.headers.get("www-authenticate")).toContain("Bearer");
  });

  test("401 response body is JSON with actionable message", async () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", { method: "POST" });
    const res = checkIncomingAuth(req, { incomingAuthToken: "s3cret" });
    const body = await res!.json() as { error?: { type?: string; message?: string } };
    expect(body.error?.type).toBe("unauthorized");
    expect(body.error?.message).toContain("Authorization");
    expect(body.error?.message).toContain("DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN");
  });

  test("does not leak the expected token in the 401 body (defensive)", async () => {
    const req = new Request("http://127.0.0.1:44100/v1/messages", { method: "POST" });
    const res = checkIncomingAuth(req, { incomingAuthToken: "s3cret-do-not-leak" });
    const body = await res!.text();
    expect(body).not.toContain("s3cret-do-not-leak");
  });
});


// ───────────────────────────────────────────────────────────────────
// P0-7 — JSONL rotation (added 2026-06-09 after audit)
// ───────────────────────────────────────────────────────────────────

describe("parseOptionalPositiveInt (P0-7 helper)", () => {
  test("undefined → null (env unset)", () => {
    expect(parseOptionalPositiveInt(undefined, "ANY")).toBeNull();
  });

  test("empty string → null", () => {
    expect(parseOptionalPositiveInt("", "ANY")).toBeNull();
  });

  test("whitespace → null", () => {
    expect(parseOptionalPositiveInt("   ", "ANY")).toBeNull();
  });

  test("happy path: valid positive int", () => {
    expect(parseOptionalPositiveInt("1048576", "ANY")).toBe(1048576);
  });

  test("trims surrounding whitespace before parsing", () => {
    expect(parseOptionalPositiveInt("  500  ", "ANY")).toBe(500);
  });

  test("zero throws (fail loud — not a useful rotation size)", () => {
    expect(() => parseOptionalPositiveInt("0", "DATACORE_X")).toThrow(/DATACORE_X.*positive integer/);
  });

  test("negative throws", () => {
    expect(() => parseOptionalPositiveInt("-1", "DATACORE_X")).toThrow(/DATACORE_X.*positive integer/);
  });

  test("float throws (no implicit truncation)", () => {
    expect(() => parseOptionalPositiveInt("1.5", "DATACORE_X")).toThrow(/positive integer/);
  });

  test("non-numeric throws", () => {
    expect(() => parseOptionalPositiveInt("lots", "DATACORE_X")).toThrow(/positive integer/);
  });

  test("error names the env var so operators know what to fix", () => {
    expect(() => parseOptionalPositiveInt("oops", "DATACORE_FOO_BAR")).toThrow(/DATACORE_FOO_BAR/);
  });
});

describe("rotatedPathFor (P0-7 rename target)", () => {
  test("appends ISO timestamp with colons replaced by dashes", () => {
    const when = new Date("2026-06-09T10:30:45.123Z");
    expect(rotatedPathFor("/var/log/llm-usage.jsonl", when)).toBe(
      "/var/log/llm-usage.jsonl.2026-06-09T10-30-45-123Z",
    );
  });

  test("works with relative paths", () => {
    const when = new Date("2026-01-01T00:00:00.000Z");
    expect(rotatedPathFor("foo.jsonl", when)).toBe("foo.jsonl.2026-01-01T00-00-00-000Z");
  });

  test("produced path has no colons (valid filename on all FS)", () => {
    const when = new Date();
    const result = rotatedPathFor("/x/y.jsonl", when);
    expect(result).not.toContain(":");
  });
});

describe("appendUsageRecordWithRotation (P0-7)", () => {
  // Synthesize a UsageRecord shape that matches the production
  // contract without depending on the production helper (which would
  // pull in extra deps). Only the fields the appender serializes
  // matter here.
  function syntheticRecord(requestId: string): Parameters<typeof appendUsageRecordWithRotation>[1] {
    return {
      ts: "2026-06-09T00:00:00.000Z",
      request_id: requestId,
      model: "azure-gpt-5.4-mini",
      input_tokens: 10,
      cached_tokens: null,
      output_tokens: 5,
      cache_hit_pct: null,
      duration_ms: 123,
      status: 200,
      injected: { prompt_cache_key: false, max_output_tokens: false, reasoning_effort: false },
      retried_after_rollback: false,
      cost_cents: null,
      pricing_table_version: null,
      retried_after_5xx: false,
      worker_session_id: null,
    };
  }

  test("rotateBytes=null → appends without rotation (backwards compat)", () => {
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "u.jsonl");
      for (let i = 0; i < 5; i += 1) {
        appendUsageRecordWithRotation(path, syntheticRecord(`r${i}`), null);
      }
      const lines = readFileSync(path, "utf8").trim().split("\n");
      expect(lines.length).toBe(5);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("rotateBytes set: no rotation while under threshold", () => {
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "u.jsonl");
      // Generous threshold — 10 KB easily holds a few records
      appendUsageRecordWithRotation(path, syntheticRecord("r1"), 10000);
      appendUsageRecordWithRotation(path, syntheticRecord("r2"), 10000);
      const lines = readFileSync(path, "utf8").trim().split("\n");
      expect(lines.length).toBe(2);
      // No rotated siblings yet
      const siblings = require("node:fs").readdirSync(dir).filter((f: string) => f.startsWith("u.jsonl."));
      expect(siblings.length).toBe(0);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("rotateBytes set: rotates when next append would exceed cap", () => {
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "u.jsonl");
      // One synthetic record is ~ 300 bytes. Set cap so the second
      // record forces rotation.
      const firstSize = JSON.stringify(syntheticRecord("r0")).length + 1;
      const cap = firstSize + 10; // just enough for one record + slack
      appendUsageRecordWithRotation(path, syntheticRecord("r0"), cap);
      appendUsageRecordWithRotation(path, syntheticRecord("r1"), cap);
      // After rotation, the current file should have only r1; r0 lives
      // in a renamed sibling
      const current = readFileSync(path, "utf8").trim().split("\n");
      expect(current.length).toBe(1);
      expect(current[0]).toContain('"r1"');
      const siblings = require("node:fs").readdirSync(dir).filter((f: string) => f.startsWith("u.jsonl."));
      expect(siblings.length).toBe(1);
      // Rotated sibling contains r0
      const rotatedContent = readFileSync(join(dir, siblings[0]), "utf8");
      expect(rotatedContent).toContain('"r0"');
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("rotation uses operator-supplied now() (injectable for determinism)", () => {
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "u.jsonl");
      const fixedNow = new Date("2026-06-09T12:34:56.789Z");
      const cap = 100; // tiny — forces rotation on second append
      appendUsageRecordWithRotation(path, syntheticRecord("r0"), cap);
      appendUsageRecordWithRotation(path, syntheticRecord("r1"), cap, { now: () => fixedNow });
      // Rotated path should embed the fixed timestamp
      expect(existsSync(join(dir, "u.jsonl.2026-06-09T12-34-56-789Z"))).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("creates parent directory if missing (matches prior appender)", () => {
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "deep", "nested", "u.jsonl");
      appendUsageRecordWithRotation(path, syntheticRecord("r0"), null);
      expect(existsSync(path)).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("doesn't rotate the very first append (no prior file)", () => {
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "u.jsonl");
      const cap = 10; // small enough that even one record would trigger naively
      appendUsageRecordWithRotation(path, syntheticRecord("r0"), cap);
      // The record landed even though it exceeds cap — first record
      // gets a free pass (otherwise no records could ever be written)
      expect(existsSync(path)).toBe(true);
      const siblings = require("node:fs").readdirSync(dir).filter((f: string) => f.startsWith("u.jsonl."));
      expect(siblings.length).toBe(0);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("unknown current size still appends rather than dropping the record", () => {
    // safeStatSize used to return 0 for any stat failure, not just a missing file.
    // The rotation gate only fires above 0, so a permissions change or a transient
    // filesystem error silently disabled rotation and let the log grow unbounded,
    // indistinguishable from a fresh file. null now means "size unknown": the append
    // still happens, because observability must not block the data path, but the
    // skipped rotation is reported instead of being silent.
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "u.jsonl");
      writeFileSync(path, "existing\n");
      let renamed = false;
      appendUsageRecordWithRotation(path, syntheticRecord("r0"), 1, {
        rename: (): void => {
          renamed = true;
        },
        statSize: (): number | null => null,
      });
      expect(renamed).toBe(false);
      expect(readFileSync(path, "utf8")).toContain("existing");
      expect(readFileSync(path, "utf8")).toContain("r0");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("a known size above the cap still rotates", () => {
    // Guards the other direction, so the null branch cannot be made to swallow the
    // rotation decision entirely.
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "u.jsonl");
      writeFileSync(path, "existing\n");
      let renamed = false;
      appendUsageRecordWithRotation(path, syntheticRecord("r0"), 1, {
        rename: (): void => {
          renamed = true;
        },
        statSize: (): number | null => 100,
      });
      expect(renamed).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("write failure does NOT throw (observability never blocks data path)", () => {
    const dir = mkdtempSync(join(tmpdir(), "rot-"));
    try {
      const path = join(dir, "u.jsonl");
      // Inject a failing append; the appender should swallow and surface to stderr
      const throwingAppend = (): void => { throw new Error("synthetic disk full"); };
      expect(() => {
        appendUsageRecordWithRotation(path, syntheticRecord("r0"), null, { append: throwingAppend });
      }).not.toThrow();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("injectCacheControlBreakpoints (P1-7 — native Anthropic cache_control)", () => {
  test("string-system (P1-7-string, 2026-06-10): converts to single-block array with cache_control", () => {
    // The fix that unblocks 95%+ of claude-azure traffic. claude-azure
    // sends system as a string by default; Anthropic's protocol accepts
    // either string or array of content blocks, but cache_control
    // markers only attach to blocks (the array form). So we LOSSLESSLY
    // convert string→single-block array WITH the cache_control marker
    // pre-attached. The system_from_string flag tells the rollback
    // path to restore the original string shape if Azure rejects.
    const body: Record<string, unknown> = { system: "You are an assistant" };
    const result = injectCacheControlBreakpoints(body);
    expect(result).toEqual({ system: true, system_from_string: true, tools: false });
    // body.system is now a single-block array with the cache_control
    // marker. The block's text field carries the original string
    // content verbatim so the conversion is lossless.
    expect(body.system).toEqual([
      {
        type: "text",
        text: "You are an assistant",
        cache_control: { type: "ephemeral" },
      },
    ]);
  });

  test("empty-string system: deliberately left alone (no content to cache)", () => {
    // Zero-length string isn't cacheable (Anthropic minimum is 1024
    // tokens). We could convert anyway and let the breakpoint be a
    // no-op, but it's simpler and clearer to skip the conversion
    // when there's literally nothing to cache.
    const body: Record<string, unknown> = { system: "" };
    const result = injectCacheControlBreakpoints(body);
    expect(result).toEqual({ system: false, system_from_string: false, tools: false });
    expect(body.system).toBe("");
  });

  test("array-system: marks the last block with cache_control:{type:'ephemeral'}", () => {
    const original = [
      { type: "text", text: "intro" },
      { type: "text", text: "details" },
    ];
    const body: Record<string, unknown> = { system: original };
    const result = injectCacheControlBreakpoints(body);
    expect(result.system).toBe(true);
    expect(result.tools).toBe(false);
    // body.system is REASSIGNED to a new array (not mutated)
    expect(body.system).not.toBe(original);
    const newSys = body.system as Array<Record<string, unknown>>;
    expect(newSys.length).toBe(2);
    expect(newSys[0]).toEqual({ type: "text", text: "intro" });
    expect(newSys[1]).toEqual({
      type: "text",
      text: "details",
      cache_control: { type: "ephemeral" },
    });
    // CRITICAL: original array and its objects must be untouched —
    // confirms we're not aliasing back to caller's body.
    expect(original[1]).toEqual({ type: "text", text: "details" });
  });

  test("non-empty tools: marks the LAST tool with cache_control", () => {
    const original = [{ name: "bash" }, { name: "edit" }, { name: "read" }];
    const body: Record<string, unknown> = { tools: original };
    const result = injectCacheControlBreakpoints(body);
    expect(result.tools).toBe(true);
    expect(result.system).toBe(false);
    expect(body.tools).not.toBe(original);
    const newTools = body.tools as Array<Record<string, unknown>>;
    expect(newTools[0]).toEqual({ name: "bash" });
    expect(newTools[1]).toEqual({ name: "edit" });
    expect(newTools[2]).toEqual({
      name: "read",
      cache_control: { type: "ephemeral" },
    });
    // Original tools untouched (non-aliasing).
    expect(original[2]).toEqual({ name: "read" });
  });

  test("empty tools array: no breakpoint added", () => {
    const body: Record<string, unknown> = { tools: [] };
    const result = injectCacheControlBreakpoints(body);
    expect(result).toEqual({ system: false, system_from_string: false, tools: false });
    expect(body.tools).toEqual([]);
  });

  test("idempotent: caller-supplied cache_control on last block is preserved", () => {
    // If the caller (e.g. a future claude code version that knows
    // about cache_control) already marked the last block, we leave
    // it exactly as-is and report system=false. This keeps the
    // contract "the middleware never overrides caller intent".
    const original = [
      { type: "text", text: "intro" },
      {
        type: "text",
        text: "details",
        cache_control: { type: "ephemeral", ttl: "1h" },
      },
    ];
    const body: Record<string, unknown> = { system: original };
    const result = injectCacheControlBreakpoints(body);
    expect(result.system).toBe(false);
    // body.system is the SAME reference — no mutation, no copy.
    expect(body.system).toBe(original);
    // Last block's cache_control unchanged (still has caller's ttl).
    expect((original[1] as Record<string, unknown>).cache_control)
      .toEqual({ type: "ephemeral", ttl: "1h" });
  });

  test("idempotent: caller-supplied cache_control on last tool is preserved", () => {
    const original = [
      { name: "bash" },
      { name: "edit", cache_control: { type: "ephemeral" } },
    ];
    const body: Record<string, unknown> = { tools: original };
    const result = injectCacheControlBreakpoints(body);
    expect(result.tools).toBe(false);
    expect(body.tools).toBe(original);
  });

  test("system + tools together: both breakpoints fire for the typical claude-azure shape", () => {
    // The shape claude-azure actually sends in production: an array
    // system message (or block-shape) plus an array of tools. Both
    // get marked; Anthropic's 4-breakpoint budget covers this with
    // room to spare.
    const body: Record<string, unknown> = {
      model: "azure-gpt-5.4",
      system: [{ type: "text", text: "you are an assistant" }],
      tools: [{ name: "bash" }, { name: "edit" }],
      messages: [{ role: "user", content: "hi" }],
    };
    const result = injectCacheControlBreakpoints(body);
    expect(result).toEqual({ system: true, system_from_string: false, tools: true });
    const sys = body.system as Array<Record<string, unknown>>;
    expect((sys[0] as Record<string, unknown>).cache_control).toEqual({ type: "ephemeral" });
    const tools = body.tools as Array<Record<string, unknown>>;
    expect(tools[0]).toEqual({ name: "bash" }); // first untouched
    expect((tools[1] as Record<string, unknown>).cache_control).toEqual({ type: "ephemeral" });
  });

  test("missing system + missing tools: no-op, no flags", () => {
    const body: Record<string, unknown> = {
      model: "azure-gpt-5.4",
      messages: [{ role: "user", content: "hi" }],
    };
    const result = injectCacheControlBreakpoints(body);
    expect(result).toEqual({ system: false, system_from_string: false, tools: false });
    expect(body.system).toBeUndefined();
    expect(body.tools).toBeUndefined();
  });

  test("null/non-object last block: no breakpoint added (defensive)", () => {
    // Defensive against unusual shapes (e.g. a stringified block in
    // an otherwise structured array, or a deliberate null sentinel).
    // The injector should skip rather than throw.
    const body: Record<string, unknown> = {
      system: [{ type: "text", text: "intro" }, null],
    };
    const result = injectCacheControlBreakpoints(body);
    expect(result.system).toBe(false);
  });

  test("disable via enableCacheControl=false: applyInjections skips the call entirely", () => {
    // The feature flag at the applyInjections level must short-
    // circuit. We verify by passing a body whose shape WOULD have
    // triggered the injector and asserting the flags stay false.
    const body: Record<string, unknown> = {
      model: "azure-gpt-5.4",
      system: [{ type: "text", text: "x" }],
      tools: [{ name: "bash" }],
      messages: [],
    };
    const { mutated, injected } = applyInjections(body, testConfig({ enableCacheControl: false }));
    expect(injected.cache_control_system).toBe(false);
    expect(injected.cache_control_tools).toBe(false);
    // The mutated body's system/tools should NOT carry cache_control.
    const sys = mutated.system as Array<Record<string, unknown>>;
    expect(sys[0].cache_control).toBeUndefined();
    const tools = mutated.tools as Array<Record<string, unknown>>;
    expect(tools[0].cache_control).toBeUndefined();
  });
});
