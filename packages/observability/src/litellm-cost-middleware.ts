#!/usr/bin/env bun
//
// Release 0.1.52 — LiteLLM cost-optimization middleware.
//
// A thin Bun HTTP server that sits between claude-azure (and any other
// Anthropic-protocol caller) and the dockerized LiteLLM proxy. It
// auto-injects four optional Azure-side cost-saving fields before
// forwarding the request, tracks which fields ITSELF injected via an
// `injected` provenance map, and on Azure 400-with-known-pattern
// rejections retries the request stripping only its own additions.
//
// The four levers folded in here (matching the cost-and-lifecycle
// improvements ledger T1, T2, T3, T6 plus a light T4):
//
//   T1 (prompt_cache_key) — derive a per-request cache key from the
//        canonical model alias plus a 12-char hex hash of the stable
//        prefix (system message + tools). Same-setup conversations
//        share a cache namespace; different setups isolate cleanly so
//        they do not evict each other. Azure cached input tokens cost
//        ~10-50% of fresh on the gpt-5 series — without a cache key,
//        no caching happens at all.
//
//   T2 (max_output_tokens) — cap the response size when the caller
//        has not set their own bound. Defends against tail-of-
//        distribution runaway responses where a model decides to
//        write tens of thousands of tokens on a sloppy prompt.
//
//   T3 (reasoning.effort) — default to a low effort tier for the
//        gpt-5 series reasoning-capable models. Reasoning tokens are
//        billed as output and often dominate per-call cost; default-
//        low + explicit-opt-in-high preserves the option without
//        paying for it by default.
//
//   T6 (provenance-tracked rollback) — every injection is recorded
//        in an `injected` map so the retry path can strip exactly
//        what the middleware added without touching caller-supplied
//        fields. Some Azure deployments reject newer fields with 400
//        + "unknown parameter" / "unsupported parameter"; a single
//        bounded retry stripping the middleware's own injections
//        keeps capability mismatches graceful.
//
//   T4 (light) — when DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH is set,
//        write a single JSONL line per call with the usage record
//        Azure returned (input_tokens, cached_tokens, output_tokens,
//        cache_hit_pct). The full T4 task adds a pricing-per-model
//        config + cost_cents annotation; the JSONL skeleton ships
//        now so T1's cache-hit-rate becomes immediately verifiable.
//
// Activation: change the wrapper-side DATACORE_LITELLM_BASE_URL to
// point at this middleware's port instead of the dockerized LiteLLM
// port. The middleware then forwards to DATACORE_LITELLM_UPSTREAM_URL
// (which the install populates with the previous LiteLLM URL). The
// upstream-vs-listen split keeps the failure mode obvious: if the
// middleware crashes or is misconfigured, the operator reverts one
// env var and traffic flows direct to LiteLLM again.
//
// Single-source-of-truth and no-magic-strings discipline (operator
// preference): every threshold and feature flag below reads from env;
// REQUIRED env vars fail-fast on missing, optional ones have explicit
// boolean parsing so "0" reliably disables a default-on feature.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  AZURE_MODEL_ALIASES,
  canonicalAzureModelAlias,
  isAzureModelAlias,
  supportsReasoning,
} from "@datacore/platform-contracts/ai-worker-catalog";
import {
  formatHandoffInjectionText,
  readHandoffFile,
} from "@datacore/worker-runtime/handoff-orchestrator";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { redactUrlQuerySecrets } from "@datacore/workspace-tooling/secret-redaction";

const log = createComponentLogger("cost-middleware");

// ---------------------------------------------------------------------------
// Env / config — required vars fail-fast on missing, no hardcoded defaults
// for anything an operator might reasonably need to override.
// ---------------------------------------------------------------------------

interface MiddlewareConfig {
  readonly listenPort: number;
  readonly upstreamUrl: string;
  readonly upstreamApiKey: string;
  // P0-12 Phase 1 (product-readiness 2026-06-09): the LiteLLM base
  // URL (no path) used to compute upstream URLs for non-/v1/messages
  // paths. The middleware forwards `/v1/responses` to
  // `${litellmBaseUrl}/v1/responses` for codex/copilot routing.
  // `/v1/messages` continues to use `upstreamUrl` for backwards
  // compatibility (no behavior change for existing callers).
  readonly litellmBaseUrl: string;
  readonly promptCacheKeyPrefix: string;
  readonly defaultMaxOutputTokens: number;
  readonly defaultReasoningEffort: string;
  readonly enableCacheKey: boolean;
  readonly enableMaxOutputTokens: boolean;
  readonly enableReasoningEffort: boolean;
  readonly enableRollbackRetry: boolean;
  // P1-7 (product-readiness 2026-06-09): native Anthropic cache_control
  // injection for /v1/messages route. Observed problem (2026-06-09):
  // azure-side cache hit rate for claude-azure traffic dropped to ~2%
  // while T1 prompt_cache_key was being injected on every request.
  // Root cause: prompt_cache_key is an OpenAI Responses field;
  // LiteLLM strips it during Anthropic /v1/messages → Azure
  // translation because it isn't a valid Anthropic body field. The
  // native Anthropic mechanism is cache_control: {type:"ephemeral"}
  // on the last block of system / tools, which LiteLLM DOES
  // translate to Azure's caching mechanism correctly. Defaults ON
  // (same as enableCacheKey) per the existing T1/T2/T3 pattern.
  readonly enableCacheControl: boolean;
  readonly usageLogPath: string | null;
  readonly upstreamTimeoutMs: number;
  readonly stateDir: string | null;
  // T4 (0.1.55): optional pricing table for cost_cents annotation.
  // Null when DATACORE_PRICING_TABLE_PATH is unset; loadConfig throws
  // if the path is set but the file is missing/malformed.
  readonly pricingTable: PricingTable | null;
  // T7 (0.1.57): single-shot 5xx retry. Defaults on; disable with
  // DATACORE_COST_MIDDLEWARE_ENABLE_5XX_RETRY=0. Backoff in ms is
  // required (no hardcoded default per operator SSOT discipline).
  readonly enable5xxRetry: boolean;
  readonly retry5xxBackoffMs: number;
  // P0-8 (product-readiness 2026-06-09): incoming endpoint auth.
  // When set, /v1/messages requires `Authorization: Bearer <token>`
  // matching this value. /healthz stays open so launchd healthchecks
  // and operator probes continue to work without credentials.
  // Optional env: DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN. When unset,
  // the middleware accepts unauthenticated requests (backwards
  // compatible — existing installs upgrade silently).
  readonly incomingAuthToken: string | null;
  // P0-7 (product-readiness 2026-06-09): JSONL rotation. When set,
  // size-based rotation triggers when the current file (about to
  // grow with the new record) would exceed this many bytes — the
  // existing file is renamed with a timestamp suffix and a fresh
  // JSONL is started. Optional env:
  // DATACORE_COST_MIDDLEWARE_USAGE_LOG_ROTATE_BYTES. When unset,
  // the JSONL grows unbounded (backwards compatible).
  readonly usageLogRotateBytes: number | null;
  // P1-3-consumer (2026-06-10): directory the middleware reads handoff
  // files from. Pairs with the bridge's DATACORE_AUTO_HANDOFF_OUTPUT_DIR
  // (typically the same path). When a request arrives with a worker
  // session id matching a <safe-wsid>.handoff.json file in this dir,
  // the middleware prepends the file's `summary` field to the request's
  // system message (Anthropic) or instructions (OpenAI) and renames
  // the file to .consumed so the next request from the same wsid does
  // not re-inject. Optional env: DATACORE_HANDOFF_INPUT_DIR. When
  // unset (the default), the consumer side is dormant — no behavior
  // change for existing installs that have not opted into producer-
  // side handoffs.
  readonly handoffInputDir: string | null;
  /** Optional env: DATACORE_COST_MIDDLEWARE_MAX_CONCURRENT_REQUESTS */
  readonly maxConcurrentRequests: number | null;
  /** Optional env: DATACORE_COST_MIDDLEWARE_MAX_QUEUE_DEPTH */
  readonly maxQueueDepth: number | null;
}

/** Reads an env var, throws with a clear remediation message if missing. */
function requireEnv(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const raw = env[name];
  if (typeof raw !== "string" || raw.length === 0) {
    throw new Error(
      `Missing required env var ${name}. ` +
        `litellm-cost-middleware does not fall back to a hardcoded default — set ${name} in the operator env (typically generated/azure-cli.env) and restart.`,
    );
  }
  return raw;
}

/** Reads an optional env var as an integer; throws if set but unparsable. */
function requirePositiveIntEnv(name: string, env: NodeJS.ProcessEnv = process.env): number {
  const raw = requireEnv(name, env);
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `Env var ${name} must be a positive integer; got ${JSON.stringify(raw)}.`,
    );
  }
  return value;
}

/**
 * Parses an optional boolean feature flag. Default ON unless the env
 * var is exactly "0". Any other value (including "1", "true", "")
 * means the feature is enabled. The polarity rule mirrors the
 * established convention from syntion-proxy: opt-out via "0" rather
 * than opt-in, because every injection here is intended to be safe
 * by default thanks to the provenance-tracked rollback (T6).
 */
const USAGE_LOG_PATH_VAR = "DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH";

/**
 * Resolves the usage-log path, distinguishing "intentionally disabled" from
 * "configured but unusable".
 *
 * Both previously collapsed to null, and the two call sites that write the JSONL are
 * guarded on the path being truthy, so they skipped silently with no diagnostic at
 * all. That made a misconfigured middleware indistinguishable from one that was
 * deliberately not logging, and both indistinguishable from one that was working.
 * A whitespace-only value is the specific case worth shouting about, because someone
 * set the variable and meant it to do something.
 */
function readUsageLogPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env[USAGE_LOG_PATH_VAR];
  if (raw === undefined) {
    log.info("usage_logging_disabled", {
      detail: `no ${USAGE_LOG_PATH_VAR} configured; per-request usage records will not be written`,
    });
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    log.error("usage_log_path_blank", {
      detail: `${USAGE_LOG_PATH_VAR} is set but empty, so usage logging is disabled; unset it to disable deliberately or give it a path`,
    });
    return null;
  }
  return trimmed;
}

function readFeatureFlag(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[name];
  if (typeof raw !== "string") return true;
  return raw !== "0";
}

/**
 * Parses an optional positive-integer env var. Returns null when the
 * raw value is undefined/empty/whitespace. Throws (fail-loud) when
 * the value is present but not a positive integer — silently
 * disabling on bad input would hide config errors from operators.
 * Used for env vars that enable a feature (rotation size, etc.) and
 * default to off when unset, but must not be misconfigured.
 */
export function parseOptionalPositiveInt(raw: string | undefined, name: string): number | null {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length === 0) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `Env var ${name} must be a positive integer when set; got ${JSON.stringify(raw)}.`,
    );
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): MiddlewareConfig {
  return {
    listenPort: requirePositiveIntEnv("DATACORE_COST_MIDDLEWARE_PORT", env),
    upstreamUrl: requireEnv("DATACORE_LITELLM_UPSTREAM_URL", env),
    upstreamApiKey: requireEnv("DATACORE_LITELLM_API_KEY", env),
    // P0-12 Phase 1: required for /v1/responses routing. Production
    // installs already set this env (used by the claude-azure
    // wrapper); the middleware now needs it too. Fail loudly on
    // missing so misconfigured installs surface immediately.
    litellmBaseUrl: requireEnv("DATACORE_LITELLM_BASE_URL", env),
    promptCacheKeyPrefix: requireEnv("DATACORE_PROMPT_CACHE_KEY_PREFIX", env),
    defaultMaxOutputTokens: requirePositiveIntEnv(
      "DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS",
      env,
    ),
    defaultReasoningEffort: requireEnv(
      "DATACORE_LITELLM_DEFAULT_REASONING_EFFORT",
      env,
    ),
    enableCacheKey: readFeatureFlag("DATACORE_COST_MIDDLEWARE_ENABLE_CACHE_KEY", env),
    enableMaxOutputTokens: readFeatureFlag(
      "DATACORE_COST_MIDDLEWARE_ENABLE_MAX_OUTPUT",
      env,
    ),
    enableReasoningEffort: readFeatureFlag(
      "DATACORE_COST_MIDDLEWARE_ENABLE_REASONING_EFFORT",
      env,
    ),
    enableRollbackRetry: readFeatureFlag(
      "DATACORE_COST_MIDDLEWARE_ENABLE_ROLLBACK_RETRY",
      env,
    ),
    // P1-7 (product-readiness 2026-06-09): default ON (matches T1).
    // Operators can disable for synthetic-load testing of the
    // un-cached path via DATACORE_COST_MIDDLEWARE_ENABLE_CACHE_CONTROL=0.
    enableCacheControl: readFeatureFlag(
      "DATACORE_COST_MIDDLEWARE_ENABLE_CACHE_CONTROL",
      env,
    ),
    usageLogPath: readUsageLogPath(env),
    upstreamTimeoutMs: requirePositiveIntEnv(
      "DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS",
      env,
    ),
    stateDir: env.DATACORE_COST_MIDDLEWARE_STATE_DIR || null,
    // T4 (0.1.55): opt-in cost annotation. When unset, every JSONL
    // record gets cost_cents=null and pricing_table_version=null.
    // When set, loadPricingTableFromPath fails fast on missing or
    // malformed file — we never silently miss pricing.
    pricingTable: loadPricingTableFromPath(env.DATACORE_PRICING_TABLE_PATH),
    // T7 (0.1.57): single-shot 5xx retry on 502/503/504 with bounded
    // backoff. Defaults on so production gets resilience by default;
    // disable explicitly with DATACORE_COST_MIDDLEWARE_ENABLE_5XX_RETRY=0
    // for synthetic-load testing of the unretried path. Backoff is
    // required (no hardcoded value, operator pick).
    enable5xxRetry: readFeatureFlag(
      "DATACORE_COST_MIDDLEWARE_ENABLE_5XX_RETRY",
      env,
    ),
    retry5xxBackoffMs: requirePositiveIntEnv(
      "DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS",
      env,
    ),
    // P0-8 (product-readiness 2026-06-09): optional incoming endpoint
    // auth. When the env is unset/empty, middleware accepts unauth'd
    // requests (backwards compatible). When set, /v1/messages requires
    // matching Authorization: Bearer header — /healthz stays open.
    incomingAuthToken: (env.DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN ?? "").trim() || null,
    // P0-7 (product-readiness 2026-06-09): optional JSONL size cap
    // triggering rotation. When unset/empty, JSONL grows unbounded
    // (backwards compatible). When set as a positive integer, the
    // appender renames the file with a timestamp suffix when adding
    // the new record would push past the cap, then starts a fresh
    // file. Malformed values (non-integer, zero, negative) throw to
    // fail loudly rather than silently disable rotation.
    usageLogRotateBytes: parseOptionalPositiveInt(
      env.DATACORE_COST_MIDDLEWARE_USAGE_LOG_ROTATE_BYTES,
      "DATACORE_COST_MIDDLEWARE_USAGE_LOG_ROTATE_BYTES",
    ),
    // P1-3-consumer (2026-06-10): opt-in handoff summary injection.
    // When unset/empty, injectHandoffSummary is a no-op for every
    // request and there is no behavior change. When set, the
    // middleware reads <handoffInputDir>/<safe-wsid>.handoff.json
    // for each request whose worker session id resolves; prepends
    // the file's `summary` field to body.system (Anthropic) or
    // body.instructions (OpenAI); and renames the file to .consumed
    // so the next request from the same wsid does not re-inject.
    handoffInputDir: (env.DATACORE_HANDOFF_INPUT_DIR ?? "").trim() || null,
    maxConcurrentRequests: parseOptionalPositiveInt(
      env.DATACORE_COST_MIDDLEWARE_MAX_CONCURRENT_REQUESTS,
      "DATACORE_COST_MIDDLEWARE_MAX_CONCURRENT_REQUESTS",
    ),
    maxQueueDepth: parseOptionalPositiveInt(
      env.DATACORE_COST_MIDDLEWARE_MAX_QUEUE_DEPTH,
      "DATACORE_COST_MIDDLEWARE_MAX_QUEUE_DEPTH",
    ),
  };
}

// ---------------------------------------------------------------------------
// Pure helpers — exported for unit tests.
// ---------------------------------------------------------------------------

/**
 * The "stable prefix" of a request: the parts that should not change
 * across calls in a single agentic conversation. We hash these to
 * derive a cache key namespace so two conversations on the same model
 * but different setups do not collide.
 *
 * Conservative choice of fields: system message(s) and the tools
 * array. Both are typically held constant across a conversation. The
 * user/assistant turn history is intentionally NOT included — that
 * grows turn-by-turn, and including it would defeat caching entirely.
 *
 * Anthropic protocol shape (what claude-azure sends): { model,
 * messages: [{role:"user"|"assistant", content:...}], system?, tools? }.
 */
export function extractStablePrefix(reqBody: Record<string, unknown>): unknown {
  return {
    system: reqBody.system ?? null,
    tools: reqBody.tools ?? null,
  };
}

/**
 * Returns a stable 12-character hex hash of the stable prefix. 12 hex
 * chars = 48 bits of entropy — overwhelming for the small number of
 * setups any operator will run concurrently, and short enough to fit
 * comfortably within Azure's 64-char cache key budget alongside the
 * model alias and the configured base prefix.
 *
 * Uses Bun.hash because it's available in the runtime we already
 * require (the wrappers run on Bun). Falling back to a JS hash would
 * be portable but not needed.
 */
export function hashStablePrefix(prefix: unknown): string {
  const json = JSON.stringify(prefix);
  // Bun.hash returns a 64-bit unsigned integer as a bigint. We hex it
  // and pad to 16 chars, then take the first 12 — deterministic and
  // collision-resistant for this volume.
  const h = (globalThis as { Bun?: { hash: (input: string) => bigint } }).Bun?.hash(json);
  if (typeof h === "bigint") {
    return h.toString(16).padStart(16, "0").slice(0, 12);
  }
  // Fallback: deterministic FNV-1a 32-bit, hexed and padded. Never
  // expected to fire in production (Bun.hash is always available),
  // but keeps the function pure-callable from non-Bun test runners.
  let acc = 0x811c9dc5;
  for (let i = 0; i < json.length; i += 1) {
    acc ^= json.charCodeAt(i);
    acc = Math.imul(acc, 0x01000193) >>> 0;
  }
  return acc.toString(16).padStart(8, "0").padEnd(12, "0").slice(0, 12);
}

/**
 * Azure prompt_cache_key is capped at 64 characters. We construct
 * `${prefix}-${modelAlias}-${prefixHash}`. The model alias is the
 * canonical Azure alias (e.g. "azure-gpt-5.4") not the deployment
 * name, because LiteLLM does the alias→deployment mapping and our
 * cache-namespace boundary should be at the alias level (cache hits
 * don't cross deployments anyway).
 */
export const PROMPT_CACHE_KEY_MAX_LENGTH = 64;

export function buildPromptCacheKey(
  basePrefix: string,
  modelAlias: string,
  prefixHash: string,
): string {
  const canonical = canonicalAzureModelAlias(modelAlias);
  return `${basePrefix}-${canonical}-${prefixHash}`.slice(0, PROMPT_CACHE_KEY_MAX_LENGTH);
}

/**
 * Whether the requested model is empirically known to accept the
 * Anthropic-protocol `reasoning.effort` request field at the
 * deployed Azure endpoint.
 *
 * Delegates to the AI worker catalog's `supportsReasoning`, which is
 * the SSOT. Pre-0.1.54 this function returned true for the entire
 * AZURE_MODEL_ALIASES set on a now-falsified assumption that every
 * gpt-5-series Azure deployment accepted reasoning. Empirically the
 * gpt-5.4 family rejects the field with a 400 — see catalog
 * AZURE_REASONING_CAPABLE doc for the probe procedure.
 */
export function isReasoningCapableModel(modelAlias: string): boolean {
  if (supportsReasoning(modelAlias)) return true;
  // Accept canonical aliases that map to a reasoning-capable model
  // (e.g. the caller used a deployment name instead of an alias).
  const canonical = canonicalAzureModelAlias(modelAlias);
  return supportsReasoning(canonical);
}

/**
 * Provenance map: which optimization fields THIS middleware injected
 * on a given request. Used by the rollback path to strip exactly the
 * fields we added without touching caller-supplied fields.
 */
export interface InjectionProvenance {
  readonly prompt_cache_key: boolean;
  readonly max_output_tokens: boolean;
  readonly reasoning_effort: boolean;
  // P1-7 (product-readiness 2026-06-09): set true when the middleware
  // added a cache_control:{type:"ephemeral"} breakpoint to the last
  // block of body.system. Separate from cache_control_tools because
  // either side may already have caller-supplied cache_control,
  // in which case the middleware preserves it and the corresponding
  // flag stays false.
  readonly cache_control_system: boolean;
  // P1-7-string (2026-06-10): set true when body.system arrived as a
  // STRING and the middleware converted it to a single-block array
  // form to make the cache_control breakpoint legal. When this flag
  // is true, cache_control_system is ALSO true (the conversion is
  // the means by which the breakpoint was added). The rollback path
  // uses this flag to know it must convert back to string shape, not
  // just strip cache_control from the last block. Without this flag,
  // 95%+ of claude-azure traffic (which sends system as a string)
  // would never get a cache_control breakpoint and would pay full
  // input price on every call.
  readonly cache_control_system_from_string: boolean;
  // P1-7: set true when the middleware added cache_control to the
  // last entry of body.tools.
  readonly cache_control_tools: boolean;
  // P1-3-consumer (2026-06-10): set true when injectHandoffSummary
  // prepended a handoff summary to body.system (Anthropic) or
  // body.instructions (OpenAI) AND renamed the source file to
  // .consumed. Unlike the other provenance flags, this one is NOT
  // unwound by removeInjectedFields — the prepended summary is
  // semantically legitimate content (a system message, not an
  // injection-prone API field), and the source file has already
  // been renamed so there is nothing to restore even if we wanted
  // to. A retry-after-rollback retries with the summary still in
  // place, which is the correct behavior.
  readonly handoff_summary: boolean;
}

/**
 * P1-7 (product-readiness 2026-06-09): inject native Anthropic
 * cache_control:{type:"ephemeral"} breakpoints into the system and
 * tools of an Anthropic /v1/messages body. Mutates the body in
 * place; returns flags indicating what was touched so the rollback
 * path can undo exactly the middleware's changes if Azure ever
 * rejects them.
 *
 * Behavior:
 * - body.system is a STRING → REWRITE to single-block array form
 *   with cache_control on the synthetic block. This is the load-
 *   bearing case for claude-azure traffic — Anthropic's protocol
 *   accepts system as either a string OR an array, but cache_control
 *   markers only attach to content blocks (the array form). Without
 *   this rewrite, 95%+ of claude-azure traffic never gets a system
 *   breakpoint and Azure never engages prompt-prefix-cache, so the
 *   operator pays full input price on every call. The conversion is
 *   semantically equivalent — `[{type:"text", text:S}]` and `S` are
 *   the same content from Anthropic's standpoint — and the rollback
 *   path uses the `cache_control_system_from_string` provenance
 *   flag to restore the original string shape if Azure ever rejects.
 *   Empty strings (length 0) are left as-is — no content to cache.
 * - body.system is an ARRAY of blocks → set cache_control on the
 *   LAST block IF that block doesn't already carry one. (Anthropic
 *   caches up through the marked block, so the last block is the
 *   maximally-covering breakpoint.)
 * - body.tools is a non-empty array → set cache_control on the LAST
 *   tool object IF it doesn't already carry one. (Tools sit AFTER
 *   system in Anthropic's cache prefix order, so a tools breakpoint
 *   caches "system + tools" together — the bigger prefix for the
 *   same one breakpoint slot.)
 *
 * Idempotent: a block / tool that already carries cache_control is
 * left alone. Callers that pre-mark their own breakpoints aren't
 * double-marked.
 *
 * Anthropic supports up to 4 cache_control breakpoints per request;
 * this function adds at most 2 (system + tools), well within
 * budget.
 */
export function injectCacheControlBreakpoints(
  body: Record<string, unknown>,
): {
  readonly system: boolean;
  readonly system_from_string: boolean;
  readonly tools: boolean;
} {
  let system = false;
  let system_from_string = false;
  let tools = false;

  const sys = body.system;
  // --- system: STRING case (the load-bearing rewrite) ---
  // Convert string→single-block array WITH the breakpoint in one
  // step. The rollback path reads system_from_string and restores
  // by extracting the lone block's `.text` field. Keep the original
  // string content verbatim so the conversion is lossless.
  if (typeof sys === "string" && sys.length > 0) {
    body.system = [
      {
        type: "text",
        text: sys,
        cache_control: { type: "ephemeral" },
      },
    ];
    system = true;
    system_from_string = true;
  } else if (Array.isArray(sys) && sys.length > 0) {
    // --- system: ARRAY case (preserve original shape) ---
    // We REASSIGN body.system to a new array with a new last block —
    // never mutate the existing array or its objects in place. Reason:
    // applyInjections uses a shallow copy of the caller's body, so the
    // inner array/object references are shared with the caller. In-place
    // mutation would leak the cache_control breakpoint back into the
    // caller's original body and break the apply→rollback symmetry
    // contract enforced by the round-trip test.
    const last = sys[sys.length - 1];
    if (
      last !== null &&
      typeof last === "object" &&
      !Array.isArray(last) &&
      !("cache_control" in last)
    ) {
      const lastMarked = {
        ...(last as Record<string, unknown>),
        cache_control: { type: "ephemeral" },
      };
      body.system = [...sys.slice(0, -1), lastMarked];
      system = true;
    }
  }

  // --- tools (same non-mutation pattern) ---
  const toolsField = body.tools;
  if (Array.isArray(toolsField) && toolsField.length > 0) {
    const last = toolsField[toolsField.length - 1];
    if (
      last !== null &&
      typeof last === "object" &&
      !Array.isArray(last) &&
      !("cache_control" in last)
    ) {
      const lastMarked = {
        ...(last as Record<string, unknown>),
        cache_control: { type: "ephemeral" },
      };
      body.tools = [...toolsField.slice(0, -1), lastMarked];
      tools = true;
    }
  }

  return { system, system_from_string, tools };
}

/**
 * P1-3-consumer (2026-06-10) — read the handoff summary file produced
 * by the bridge orchestrator (deploy/host-worker-bridge/src/handoff-
 * orchestrator.ts) for the request's worker session id, and prepend
 * the summary to the request body so the successor model starts with
 * orientation context.
 *
 * Pairs with the producer side shipped in commits b655db8 (lean
 * summarizer) + 7e7440c (bridge wiring). Together they form the full
 * Manager/Worker handoff loop: when a worker session crosses its
 * token threshold, the bridge dispatches T8 (lean) to produce a
 * natural-language summary and persists it to disk; then the next
 * request from the SAME wsid arrives at this middleware, this helper
 * reads the file, prepends the summary, and renames the file to
 * .consumed so subsequent requests don't re-inject.
 *
 * Wire-shape contract (must match handoff-orchestrator.ts):
 * - File path: `<handoffInputDir>/<safe-wsid>.handoff.json`
 * - safe-wsid: workerSessionId with non-[A-Za-z0-9._-] replaced by `_`
 * - File contents: JSON-stringified HandoffTriggerEvent (the producer
 *   writes the whole event; we only read .summary)
 * - .summary is `string | null | undefined`. Only non-empty trimmed
 *   strings inject. null/undefined/whitespace are intentional
 *   signals from the producer meaning "no summary produced" — the
 *   handoff still happened, the successor just starts un-oriented.
 *
 * Prepend rules:
 * - Anthropic /v1/messages: ALWAYS produce array-shaped body.system
 *   with the summary as the FIRST block (so P1-7's cache_control
 *   marker lands on the LAST block, which is the operator's normal
 *   system content — that stays cacheable across sessions while the
 *   summary is fresh per session).
 * - OpenAI /v1/responses: body.instructions is a string; prepend
 *   summary + double newline + existing instructions.
 *
 * Failure modes (defensive, all skip-without-throw):
 * - handoffInputDir unset → no-op (the dormant case)
 * - wsid null/empty → no-op (no session to look up)
 * - file absent → no-op (the common case — no handoff for this wsid)
 * - file present but malformed JSON → warn, skip, DON'T rename (let
 *   producer fix the file)
 * - file present but summary not a non-empty trimmed string → skip,
 *   DON'T rename (let producer rewrite when it has a real summary)
 * - body.system/instructions is an unexpected type → warn, skip
 *
 * The rename to .consumed is best-effort: if it fails (permissions,
 * disk full), the injection has already mutated the body — the worst
 * case is re-injection on the next request, which is a degeneracy
 * but not data loss. Logged as error for operator awareness.
 *
 * Pure-ish: mutates body and the filesystem (rename), reads from the
 * filesystem (file read), but otherwise has no hidden state. Returns
 * the same shape as injectCacheControlBreakpoints so the call site
 * can fold the flag into the provenance map.
 */
export function injectHandoffSummary(
  body: Record<string, unknown>,
  workerSessionId: string | null,
  handoffInputDir: string | null,
  protocol: "anthropic" | "openai",
): { readonly injected: boolean } {
  if (handoffInputDir === null || handoffInputDir.length === 0) {
    return { injected: false };
  }
  if (workerSessionId === null || workerSessionId.length === 0) {
    return { injected: false };
  }

  // Mirror the bridge's sanitization (see handoff-orchestrator.ts
  // handoffFilePathFor). Worker session ids are caller-supplied and
  // CANNOT be trusted as path fragments without scrubbing.
  const safe = workerSessionId.replace(/[^A-Za-z0-9._-]/g, "_");
  const filePath = join(handoffInputDir, `${safe}.handoff.json`);

  let parsedHandoff;
  try {
    parsedHandoff = readHandoffFile(filePath);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.warn("handoff_file_malformed", { path: filePath, detail: msg });
    return { injected: false };
  }

  if (parsedHandoff === null) {
    // File absent, unreadable, or malformed — the common case for
    // non-handoff requests. Don't log on absence.
    return { injected: false };
  }

  const injectionText = formatHandoffInjectionText({
    summary: parsedHandoff.summary ?? null,
    structuredSummary: parsedHandoff.structured_summary ?? null,
  });
  if (injectionText === null || injectionText.length === 0) {
    return { injected: false };
  }
  const summary = injectionText;

  if (protocol === "anthropic") {
    const existing = body.system;
    const summaryBlock = { type: "text", text: summary };
    if (existing === undefined || existing === null) {
      body.system = [summaryBlock];
    } else if (typeof existing === "string") {
      // Always produce array-shaped system. Reasoning: the operator's
      // original system content is the stable, cacheable part; the
      // summary is fresh per session. Keeping them as separate blocks
      // lets P1-7's array path mark the LAST block (the original
      // content) with cache_control while leaving the summary block
      // uncached (correct — caching a per-session summary defeats
      // the cache purpose since the prefix changes each session).
      body.system = [summaryBlock, { type: "text", text: existing }];
    } else if (Array.isArray(existing)) {
      body.system = [summaryBlock, ...existing];
    } else {
      log.warn("handoff_system_type_unexpected", { type: typeof existing });
      return { injected: false };
    }
  } else {
    // OpenAI /v1/responses: instructions is a flat string. Prepend
    // summary + double newline so the boundary is visible to the
    // model without inventing protocol structure.
    const existing = body.instructions;
    if (existing === undefined || existing === null) {
      body.instructions = summary;
    } else if (typeof existing === "string") {
      body.instructions = existing.length === 0 ? summary : `${summary}\n\n${existing}`;
    } else {
      log.warn("handoff_instructions_type_unexpected", { type: typeof existing });
      return { injected: false };
    }
  }

  // Single-fire: rename the source file so the next request from the
  // same wsid does not re-inject. Failure is logged but does NOT
  // unwind the body mutation — the request has already been shaped
  // correctly; the worst case is a re-inject on the next request,
  // which is a degeneracy (operator sees the same summary twice) but
  // not data loss.
  try {
    renameSync(filePath, `${filePath}.consumed`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error("handoff_mark_consumed_failed", { path: filePath, detail: msg });
  }

  return { injected: true };
}

/**
 * Applies the four injections to a parsed request body, returning a
 * mutated copy plus the provenance map. Caller-set values are never
 * overwritten — every injection is gated on the caller NOT having
 * provided the field.
 *
 * Pure: takes config explicitly, does not read process.env directly.
 */
export function applyInjections(
  reqBody: Record<string, unknown>,
  config: MiddlewareConfig,
): { readonly mutated: Record<string, unknown>; readonly injected: InjectionProvenance } {
  const mutated: Record<string, unknown> = { ...reqBody };
  const injected = {
    prompt_cache_key: false,
    max_output_tokens: false,
    reasoning_effort: false,
    cache_control_system: false,
    cache_control_system_from_string: false,
    cache_control_tools: false,
    handoff_summary: false,
  };

  const modelAlias = typeof reqBody.model === "string" ? reqBody.model : "";

  // T1 — prompt_cache_key with prefix hash.
  if (
    config.enableCacheKey &&
    !mutated.prompt_cache_key &&
    modelAlias.length > 0
  ) {
    const hash = hashStablePrefix(extractStablePrefix(reqBody));
    mutated.prompt_cache_key = buildPromptCacheKey(
      config.promptCacheKeyPrefix,
      modelAlias,
      hash,
    );
    injected.prompt_cache_key = true;
  }

  // T2 — max_output_tokens cap.
  if (
    config.enableMaxOutputTokens &&
    typeof mutated.max_output_tokens !== "number" &&
    typeof mutated.max_tokens !== "number"
  ) {
    // Anthropic protocol uses `max_tokens`; OpenAI Responses API uses
    // `max_output_tokens`. We inject whichever the caller speaks.
    // claude-azure speaks Anthropic protocol (via LiteLLM translation)
    // so `max_tokens` is the field actually emitted on the wire.
    mutated.max_tokens = config.defaultMaxOutputTokens;
    injected.max_output_tokens = true;
  }

  // T3 — reasoning.effort default for reasoning-capable models.
  if (
    config.enableReasoningEffort &&
    isReasoningCapableModel(modelAlias) &&
    !(mutated.reasoning && typeof mutated.reasoning === "object" &&
      (mutated.reasoning as Record<string, unknown>).effort)
  ) {
    const existing =
      typeof mutated.reasoning === "object" && mutated.reasoning !== null
        ? (mutated.reasoning as Record<string, unknown>)
        : {};
    mutated.reasoning = { ...existing, effort: config.defaultReasoningEffort };
    injected.reasoning_effort = true;
  }

  // P1-7 — native Anthropic cache_control breakpoints. Runs LAST so
  // it operates on the post-injection body (T1's prompt_cache_key is
  // a top-level field, doesn't interact with system/tools shape; T2
  // and T3 don't touch system/tools at all). For /v1/messages
  // traffic LiteLLM honors cache_control and translates it to the
  // upstream Azure cache mechanism — unlike prompt_cache_key which
  // is silently dropped during Anthropic → Azure protocol
  // translation. Both injections coexist: prompt_cache_key is
  // harmless if stripped, cache_control is the load-bearing one.
  if (config.enableCacheControl) {
    const cc = injectCacheControlBreakpoints(mutated);
    injected.cache_control_system = cc.system;
    injected.cache_control_system_from_string = cc.system_from_string;
    injected.cache_control_tools = cc.tools;
  }

  return { mutated, injected };
}

/**
 * Returns a copy of `body` with the fields the middleware itself
 * injected removed. Caller-supplied fields are preserved. Used by
 * the rollback path when Azure rejects an injected field.
 */
export function removeInjectedFields(
  body: Record<string, unknown>,
  injected: InjectionProvenance,
): Record<string, unknown> {
  const clean: Record<string, unknown> = { ...body };
  if (injected.prompt_cache_key) delete clean.prompt_cache_key;
  if (injected.max_output_tokens) {
    delete clean.max_output_tokens;
    delete clean.max_tokens;
  }
  if (injected.reasoning_effort) {
    if (
      clean.reasoning &&
      typeof clean.reasoning === "object" &&
      !Array.isArray(clean.reasoning)
    ) {
      const r = { ...(clean.reasoning as Record<string, unknown>) };
      delete r.effort;
      if (Object.keys(r).length === 0) {
        delete clean.reasoning;
      } else {
        clean.reasoning = r;
      }
    }
  }
  // P1-7 — strip middleware-added cache_control breakpoints. Runs
  // only when the corresponding flag is set, so caller-supplied
  // cache_control on other blocks / tools is preserved. Mirrors the
  // injector's "last element only" logic so we strip exactly what
  // we added.
  if (injected.cache_control_system) {
    if (injected.cache_control_system_from_string) {
      // P1-7-string (2026-06-10): we converted string→single-block
      // array form to attach cache_control. Rollback restores the
      // original string shape by extracting the lone block's text
      // field. This preserves the apply→rollback symmetry contract
      // tested by the round-trip suite — the caller's original
      // body is byte-identical after a full rollback regardless of
      // whether system arrived as string or array.
      const sys = clean.system;
      if (Array.isArray(sys) && sys.length === 1) {
        const only = sys[0];
        if (
          only !== null &&
          typeof only === "object" &&
          !Array.isArray(only) &&
          typeof (only as Record<string, unknown>).text === "string"
        ) {
          clean.system = (only as Record<string, unknown>).text;
        }
      }
    } else {
      // P1-7 (array case): caller passed an array; we marked the
      // last block. Strip the cache_control marker from the last
      // block and keep the array shape.
      const sys = clean.system;
      if (Array.isArray(sys) && sys.length > 0) {
        const last = sys[sys.length - 1];
        if (last !== null && typeof last === "object" && !Array.isArray(last)) {
          const next = { ...(last as Record<string, unknown>) };
          delete next.cache_control;
          const nextArr = [...sys];
          nextArr[sys.length - 1] = next;
          clean.system = nextArr;
        }
      }
    }
  }
  if (injected.cache_control_tools) {
    const toolsField = clean.tools;
    if (Array.isArray(toolsField) && toolsField.length > 0) {
      const last = toolsField[toolsField.length - 1];
      if (last !== null && typeof last === "object" && !Array.isArray(last)) {
        const next = { ...(last as Record<string, unknown>) };
        delete next.cache_control;
        const nextArr = [...toolsField];
        nextArr[toolsField.length - 1] = next;
        clean.tools = nextArr;
      }
    }
  }
  return clean;
}

/**
 * Pattern-matches an Azure error body to decide whether the failure
 * is plausibly caused by one of the middleware's injected fields.
 * Conservative: matches both generic "unknown parameter" / "unsupported
 * parameter" / "unrecognized" phrases AND the specific field names
 * the middleware injects. False positives are cheap (one extra retry),
 * false negatives mean the operator sees the raw Azure error.
 */
/**
 * T7 (0.1.57) — does an upstream status code indicate a retriable
 * 5xx? Returns true ONLY for 502, 503, 504 (the proxy/transient
 * tier). 500 and 501 are excluded because they're usually
 * deterministic application errors that a retry would only amplify.
 *
 * The middleware uses a SINGLE retry attempt — more would amplify
 * load on an upstream that's already returning errors. The 250ms
 * (or operator-configured) backoff between attempts gives the
 * upstream's loadbalancer time to fail over a struggling instance.
 */
export function shouldRetryOn5xx(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

export function shouldRetryStrippingInjected(
  status: number,
  errBody: string,
  injected: InjectionProvenance,
): boolean {
  if (status !== 400) return false;
  // No point retrying if we didn't inject anything in the first
  // place — that just doubles the request rate for no benefit.
  if (!injected.prompt_cache_key && !injected.max_output_tokens && !injected.reasoning_effort) {
    return false;
  }
  const body = errBody.toLowerCase();
  if (
    body.includes("unknown parameter") ||
    body.includes("unsupported parameter") ||
    body.includes("unrecognized request argument") ||
    body.includes("unrecognized parameter")
  ) {
    return true;
  }
  if (injected.prompt_cache_key && body.includes("prompt_cache_key")) return true;
  if (injected.max_output_tokens && (body.includes("max_output_tokens") || body.includes("max_tokens"))) {
    return true;
  }
  if (injected.reasoning_effort && body.includes("reasoning")) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Usage extraction (T4 full) — handles both SSE streams and non-stream
// JSON responses. Dispatches on Content-Type. Annotates each record
// with cost_cents when a pricing table is loaded.
// ---------------------------------------------------------------------------

interface UsageRecord {
  readonly ts: string;
  readonly request_id: string;
  readonly model: string | null;
  readonly input_tokens: number | null;
  readonly cached_tokens: number | null;
  readonly output_tokens: number | null;
  readonly cache_hit_pct: number | null;
  readonly duration_ms: number | null;
  readonly status: number;
  readonly injected: InjectionProvenance | null;
  readonly retried_after_rollback: boolean;
  // T4 (0.1.55): cost annotation. Both fields are null when the
  // operator has not opted into pricing (DATACORE_PRICING_TABLE_PATH
  // unset) or the response model is absent from the table.
  readonly cost_cents: number | null;
  readonly pricing_table_version: string | null;
  // T7 (0.1.57): whether the request was retried after a 5xx from
  // upstream. False on first-attempt success or on rollback-only
  // retry. Mutually compatible with retried_after_rollback (a
  // single call can hit both retry paths).
  readonly retried_after_5xx: boolean;
  // T9 (0.1.59): worker session identifier from the
  // `x-datacore-worker-session-id` request header. Null when the
  // caller didn't send the header (e.g. claude/codex/copilot CLIs
  // that don't forward custom headers, or operator-direct curl).
  // The auto-handoff orchestrator groups records by this field to
  // compute per-worker cumulative tokens.
  readonly worker_session_id: string | null;
  /** P2-6: schema version for JSONL evolution. Missing on disk = v0. */
  readonly schema_version?: 1;
}

/**
 * P0-7 (product-readiness 2026-06-09): builds the rename target for
 * a JSONL rotation. Returns the path the existing file is renamed to
 * before a fresh JSONL starts. The timestamp is ISO-8601 in UTC with
 * the colons replaced by dashes so the result is a valid filename on
 * every filesystem. Exported for tests.
 *
 * Example: rotatedPathFor("/var/llm-usage.jsonl", new Date("2026-06-09T10:30:45.123Z"))
 *        → "/var/llm-usage.jsonl.2026-06-09T10-30-45-123Z"
 */
export function rotatedPathFor(path: string, when: Date): string {
  const iso = when.toISOString().replace(/[:.]/g, "-");
  return `${path}.${iso}`;
}

/**
 * Node's error code for a missing filesystem entry. Named rather than inline so the
 * distinction between "absent" and "unreadable" is legible at the call site.
 */
const FILE_NOT_FOUND_CODE = "ENOENT";

/**
 * Returns the byte size of the file at `path`, 0 when the file does not exist, and
 * `null` when the size could not be determined at all.
 *
 * The three cases are distinct and were previously collapsed into 0. That mattered:
 * the rotation gate only rotates when the size is above 0, so any stat failure that
 * is not a missing file silently disabled rotation and let the log grow unbounded.
 * A permissions change or a transient filesystem error was therefore
 * indistinguishable from a fresh log, which is the same silent-absence shape this
 * middleware already guards against elsewhere.
 */
function safeStatSize(path: string): number | null {
  try {
    return statSync(path).size;
  } catch (e) {
    if ((e as { code?: string }).code === FILE_NOT_FOUND_CODE) return 0;
    return null;
  }
}

interface AppendUsageDeps {
  readonly statSize?: (path: string) => number | null;
  readonly rename?: (from: string, to: string) => void;
  readonly append?: (path: string, data: string) => void;
  readonly now?: () => Date;
}

/**
 * P0-7-aware appender. When rotateBytes is null, behavior is
 * identical to the prior (unbounded-growth) appender. When set, the
 * current file's size + the new record's size is compared against
 * rotateBytes; if it would exceed, the file is renamed to
 * rotatedPathFor(path, now()) before the append. The next append
 * therefore starts a fresh JSONL.
 *
 * Exported for tests; production code calls this through
 * appendUsageRecord below which pulls deps from the real fs.
 */
export function appendUsageRecordWithRotation(
  path: string,
  record: UsageRecord,
  rotateBytes: number | null,
  deps: AppendUsageDeps = {},
): void {
  const stat = deps.statSize ?? safeStatSize;
  const rename = deps.rename ?? renameSync;
  const append = deps.append ?? appendFileSync;
  const now = deps.now ?? ((): Date => new Date());
  try {
    const dir = dirname(path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const serialized = `${JSON.stringify(record)}\n`;
    if (rotateBytes !== null) {
      const currentSize = stat(path);
      // Rotate when the resulting size would exceed the cap. We
      // include the new record's size in the calculation so a single
      // gigantic record can still land in a fresh file rather than
      // being rejected.
      if (currentSize === null) {
        // Size unknown, so the rotation decision cannot be made. Still append,
        // because observability must not block the data path, but say so: an
        // unbounded log is recoverable and a silent one is not.
        log.error("usage_log_rotation_skipped", {
          detail: "could not determine current log size; appending without rotation",
          path,
        });
      } else if (currentSize > 0 && currentSize + serialized.length > rotateBytes) {
        rename(path, rotatedPathFor(path, now()));
      }
    }
    append(path, serialized);
  } catch (e) {
    // Observability never blocks the data path; surface to stderr only.
    const msg = e instanceof Error ? e.message : String(e);
    log.error("usage_log_write_failed", { detail: msg });
  }
}

function appendUsageRecord(path: string, record: UsageRecord, rotateBytes: number | null): void {
  appendUsageRecordWithRotation(path, record, rotateBytes);
}

/**
 * Drains a ReadableStream incrementally, parses SSE frames as they
 * arrive, and returns the latest `usage` object seen. Constant
 * memory; never holds more than one chunk + a tail buffer.
 *
 * For non-SSE responses (Content-Type: application/json) use
 * scanJsonBodyForUsage instead — this scanner skips lines that don't
 * start with `data:` and would never find usage in a single-JSON
 * payload. Both are dispatched via extractUsageFromStream.
 */
async function scanStreamForUsage(stream: ReadableStream<Uint8Array>): Promise<Record<string, unknown> | null> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let usage: Record<string, unknown> | null = null;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lastNewline = buffer.lastIndexOf("\n");
      if (lastNewline < 0) continue;
      const complete = buffer.slice(0, lastNewline);
      buffer = buffer.slice(lastNewline + 1);
      for (const line of complete.split("\n")) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const obj = JSON.parse(payload) as Record<string, unknown>;
          const u =
            (obj?.response as Record<string, unknown> | undefined)?.usage ??
            (obj?.usage as Record<string, unknown> | undefined);
          if (u && typeof u === "object") usage = u as Record<string, unknown>;
        } catch {
          // Skip malformed frame; SSE allows arbitrary text on data lines.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  return usage;
}

/**
 * Drains a ReadableStream fully, parses the accumulated bytes as a
 * single JSON object, and returns `body.usage` if present. Anthropic
 * non-streaming responses look like:
 *
 *   { "id": "...", "type": "message", "usage": {...}, "content": [...] }
 *
 * The whole body must be buffered (no incremental dance like SSE),
 * but non-streaming responses are bounded by max_tokens so this is
 * safe for the same reason the upstream JSON parsing of the request
 * body is safe.
 */
async function scanJsonBodyForUsage(stream: ReadableStream<Uint8Array>): Promise<Record<string, unknown> | null> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
    }
    buffer += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  const trimmed = buffer.trim();
  if (!trimmed) return null;
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    const u =
      (obj?.response as Record<string, unknown> | undefined)?.usage ??
      (obj?.usage as Record<string, unknown> | undefined);
    return u && typeof u === "object" ? (u as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Dispatches between SSE and JSON usage extraction based on the
 * upstream Content-Type. text/event-stream → SSE incremental
 * parser; everything else → JSON whole-body parser. The fallback
 * to JSON is deliberate: Azure may omit Content-Type or send
 * application/json; charset=utf-8 with whitespace variations, and
 * scanStreamForUsage on a non-SSE body would silently return null.
 */
export async function extractUsageFromStream(
  stream: ReadableStream<Uint8Array>,
  contentType: string | null,
): Promise<Record<string, unknown> | null> {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("text/event-stream")) {
    return scanStreamForUsage(stream);
  }
  return scanJsonBodyForUsage(stream);
}

// ---------------------------------------------------------------------------
// Pricing table (T4 full) — opt-in cost annotation. Loader fails fast
// on malformed input; usage of the table is best-effort per-record
// (missing model → cost_cents stays null without aborting the record).
// ---------------------------------------------------------------------------

export interface ModelPricing {
  readonly input_per_million: number;
  readonly cached_input_per_million: number;
  readonly output_per_million: number;
}

export interface PricingTable {
  readonly version: string;
  readonly currency: string;
  readonly models: Record<string, ModelPricing>;
}

/**
 * Parses a pricing-table JSON document and returns a frozen
 * PricingTable. Throws on any structural defect — the loader is
 * strict because a silently wrong pricing table would produce
 * silently wrong cost_cents.
 */
export function parsePricingTable(raw: string): PricingTable {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`Pricing table is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Pricing table root must be a JSON object.");
  }
  const root = parsed as Record<string, unknown>;
  const version = root.version;
  if (typeof version !== "string" || version.trim() === "") {
    throw new Error("Pricing table is missing a non-empty string 'version' field.");
  }
  const currency = root.currency;
  if (typeof currency !== "string" || currency.trim() === "") {
    throw new Error("Pricing table is missing a non-empty string 'currency' field.");
  }
  const modelsRaw = root.models;
  if (!modelsRaw || typeof modelsRaw !== "object" || Array.isArray(modelsRaw)) {
    throw new Error("Pricing table 'models' must be a JSON object mapping model alias to per-million rates.");
  }
  const models: Record<string, ModelPricing> = {};
  for (const [alias, entryRaw] of Object.entries(modelsRaw as Record<string, unknown>)) {
    if (!entryRaw || typeof entryRaw !== "object" || Array.isArray(entryRaw)) {
      throw new Error(`Pricing table entry for '${alias}' must be an object with per-million rates.`);
    }
    const entry = entryRaw as Record<string, unknown>;
    const fields = ["input_per_million", "cached_input_per_million", "output_per_million"] as const;
    const built: Record<string, number> = {};
    for (const f of fields) {
      const v = entry[f];
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
        throw new Error(`Pricing table entry '${alias}.${f}' must be a non-negative finite number; got ${JSON.stringify(v)}.`);
      }
      built[f] = v;
    }
    models[alias] = built as unknown as ModelPricing;
  }
  return Object.freeze({ version, currency, models: Object.freeze(models) }) as PricingTable;
}

/**
 * Loads a pricing table from disk. Returns null when the path is
 * unset or empty — the operator hasn't opted into cost annotation.
 * Throws when the file exists but is malformed (fail-fast on
 * misconfiguration; never silently miss pricing).
 */
export function loadPricingTableFromPath(path: string | null | undefined): PricingTable | null {
  const trimmed = (path ?? "").trim();
  if (!trimmed) return null;
  if (!existsSync(trimmed)) {
    throw new Error(`DATACORE_PRICING_TABLE_PATH points at ${trimmed} but the file does not exist.`);
  }
  const raw = readFileSync(trimmed, "utf8");
  return parsePricingTable(raw);
}

/**
 * Computes cost_cents for one call against the pricing table.
 * Returns null when the model is absent from the table OR any of
 * the input fields is null. cached_tokens defaults to 0 (a call
 * with no cache hit still has its full input charged at the
 * non-cached rate).
 *
 * Formula:
 *   non_cached_input = input_tokens - cached_tokens
 *   cents = (non_cached_input * input_per_million
 *         + cached_tokens     * cached_input_per_million
 *         + output_tokens     * output_per_million) / 1e6 * 100
 *
 * Rounded to 4 decimal places (10ths of a cent) so very small
 * calls don't degenerate to 0; deliberately keeps trailing
 * precision so the operator can sum cleanly across many calls.
 */
export function computeCostCents(
  modelAlias: string | null,
  inputTokens: number | null,
  cachedTokens: number | null,
  outputTokens: number | null,
  table: PricingTable | null,
): number | null {
  if (!table || !modelAlias || inputTokens === null || outputTokens === null) return null;
  const entry = table.models[modelAlias];
  if (!entry) return null;
  const cached = cachedTokens ?? 0;
  const nonCachedInput = Math.max(0, inputTokens - cached);
  const cents =
    (nonCachedInput * entry.input_per_million +
      cached * entry.cached_input_per_million +
      outputTokens * entry.output_per_million) /
    1e6 *
    100;
  return Math.round(cents * 10000) / 10000;
}

// ---------------------------------------------------------------------------
// HTTP layer — Bun.serve. Handles /healthz and POST /v1/messages.
// ---------------------------------------------------------------------------

interface InflightContext {
  readonly requestId: string;
  readonly startedAt: number;
  readonly model: string | null;
  readonly injected: InjectionProvenance | null;
  readonly retriedAfterRollback: boolean;
  readonly usageLogPath: string | null;
  // T4 (0.1.55): pricing table threaded into the observer closure so
  // cost_cents is computed at usage-record time.
  readonly pricingTable: PricingTable | null;
  // T7 (0.1.57): whether the request was retried after a 5xx.
  readonly retriedAfter5xx: boolean;
  // T9 (0.1.59): worker session id parsed from the
  // `x-datacore-worker-session-id` request header. Null when absent.
  readonly workerSessionId: string | null;
  // P0-7 (2026-06-09): rotation cap in bytes. Null = unbounded growth.
  readonly usageLogRotateBytes: number | null;
}

async function forwardOnce(
  upstreamUrl: string,
  apiKey: string,
  body: string,
  headers: Headers,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(upstreamUrl, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        accept: headers.get("accept") ?? "text/event-stream",
        "x-api-key": apiKey,
        "anthropic-version": headers.get("anthropic-version") ?? "2023-06-01",
      },
      body,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function handleMessages(req: Request, config: MiddlewareConfig): Promise<Response> {
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  const safeUrl = redactUrlQuerySecrets(String(req.url));
  log.info("request_received", { request_id: requestId, method: req.method, url: safeUrl });

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error("request_body_read_failed", { request_id: requestId, detail: msg });
    return new Response(`failed to read request body: ${msg}`, {
      status: 400,
      headers: { "x-cost-middleware-request-id": requestId },
    });
  }

  let parsed: Record<string, unknown>;
  try {
    const value = JSON.parse(rawBody) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error("request body must be a JSON object");
    }
    parsed = value as Record<string, unknown>;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error("bad_request", { request_id: requestId, detail: msg });
    return new Response(`bad request: ${msg}`, {
      status: 400,
      headers: { "x-cost-middleware-request-id": requestId },
    });
  }

  // P1-3-consumer (2026-06-10): if a handoff summary file exists for
  // this request's worker session id, prepend its summary content
  // before applyInjections runs so P1-7 cache_control still lands
  // on the operator's original system content (the LAST block after
  // prepend) — keeping that cacheable across sessions while the
  // summary block stays fresh per session. No-op when handoffInputDir
  // is unset or no file exists for the wsid.
  const handoffWsid = extractWorkerSessionId(req);
  const handoffResult = injectHandoffSummary(
    parsed,
    handoffWsid,
    config.handoffInputDir,
    "anthropic",
  );

  const applied = applyInjections(parsed, config);
  const mutated = applied.mutated;
  // Fold the handoff_summary flag (set by injectHandoffSummary, which
  // runs BEFORE applyInjections and doesn't have access to the same
  // provenance object) into the injected map so JSONL logging and
  // rollback both see it.
  const injected: InjectionProvenance = {
    ...applied.injected,
    handoff_summary: handoffResult.injected,
  };
  const modelAlias = typeof parsed.model === "string" ? parsed.model : null;

  log.info("request_forwarding", {
    request_id: requestId,
    model: modelAlias,
    injected,
  });

  let upstreamRes: Response;
  try {
    upstreamRes = await forwardOnce(
      config.upstreamUrl,
      config.upstreamApiKey,
      JSON.stringify(mutated),
      req.headers,
      config.upstreamTimeoutMs,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const reason =
      e instanceof Error && e.name === "AbortError"
        ? `upstream timeout after ${config.upstreamTimeoutMs}ms`
        : `upstream fetch failed: ${msg}`;
    log.error("upstream_forward_failed", { request_id: requestId, reason });
    return new Response(reason, {
      status: 502,
      headers: { "x-cost-middleware-request-id": requestId },
    });
  }

  // T7 (0.1.57) — single-shot 5xx retry. Runs BEFORE the T6 rollback
  // path so a 502/503/504 caused by Azure-side transient failure
  // gets one bounded retry attempt before we fall through to the
  // T6 injected-field rollback logic. Bounded to ONE retry because
  // more amplifies load on a struggling upstream.
  let retriedAfter5xx = false;
  if (config.enable5xxRetry && shouldRetryOn5xx(upstreamRes.status)) {
    log.warn("upstream_5xx_retry", {
      request_id: requestId,
      status: upstreamRes.status,
      backoff_ms: config.retry5xxBackoffMs,
    });
    await Bun.sleep(config.retry5xxBackoffMs);
    try {
      upstreamRes = await forwardOnce(
        config.upstreamUrl,
        config.upstreamApiKey,
        JSON.stringify(mutated),
        req.headers,
        config.upstreamTimeoutMs,
      );
      retriedAfter5xx = true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("upstream_5xx_retry_failed", { request_id: requestId, detail: msg });
      return new Response(`5xx retry failed: ${msg}`, {
        status: 502,
        headers: {
          "x-cost-middleware-request-id": requestId,
          "x-cost-middleware-retried-after-5xx": "true",
        },
      });
    }
  }

  // T6 — rollback retry if the upstream rejected an injected field.
  let retriedAfterRollback = false;
  if (!upstreamRes.ok && config.enableRollbackRetry) {
    const errBody = await upstreamRes.text();
    if (shouldRetryStrippingInjected(upstreamRes.status, errBody, injected)) {
      log.warn("upstream_rollback_retry", { request_id: requestId, status: upstreamRes.status });
      const clean = removeInjectedFields(mutated, injected);
      try {
        upstreamRes = await forwardOnce(
          config.upstreamUrl,
          config.upstreamApiKey,
          JSON.stringify(clean),
          req.headers,
          config.upstreamTimeoutMs,
        );
        retriedAfterRollback = true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log.error("upstream_rollback_retry_failed", { request_id: requestId, detail: msg });
        return new Response(`rollback retry failed: ${msg}`, {
          status: 502,
          headers: { "x-cost-middleware-request-id": requestId },
        });
      }
    } else {
      // Not a known-pattern error; pass through to client.
      return new Response(errBody, {
        status: upstreamRes.status,
        headers: {
          "content-type": upstreamRes.headers.get("content-type") ?? "application/json",
          "x-cost-middleware-request-id": requestId,
        },
      });
    }
  }

  const responseHeaders: Record<string, string> = {
    "content-type": upstreamRes.headers.get("content-type") ?? "text/event-stream",
    "cache-control": "no-cache",
    "x-cost-middleware-request-id": requestId,
  };
  const upstreamRequestId =
    upstreamRes.headers.get("x-request-id") ??
    upstreamRes.headers.get("apim-request-id") ??
    "";
  if (upstreamRequestId.length > 0) {
    responseHeaders["x-upstream-request-id"] = upstreamRequestId;
  }

  if (!upstreamRes.body) {
    return new Response(null, { status: upstreamRes.status, headers: responseHeaders });
  }

  const ctx: InflightContext = {
    requestId,
    startedAt,
    model: modelAlias,
    injected,
    retriedAfterRollback,
    usageLogPath: config.usageLogPath,
    pricingTable: config.pricingTable,
    retriedAfter5xx,
    // T9 (0.1.59) + P0-12 Phase 3b: caller-supplied worker session
    // id. extractWorkerSessionId() reads the header first
    // (codex/claude/lean) with a URL-path fallback (copilot via
    // /openai/ws/<sid>/... — the wrapper's only path through copilot's
    // header-less BYOK config). Single canonical extraction; the
    // orchestrator's tracked-vs-untracked distinction is unchanged.
    workerSessionId: extractWorkerSessionId(req),
    // P0-7 (2026-06-09): rotation cap threaded from config so the
    // observer closure can apply it on the per-record append.
    usageLogRotateBytes: config.usageLogRotateBytes,
  };

  // Tee the stream — client gets one copy verbatim, the other half
  // feeds the usage scanner asynchronously. The observer dispatches
  // on Content-Type (SSE incremental vs JSON whole-body) so
  // non-streaming responses also land tokens in JSONL.
  const upstreamContentType = upstreamRes.headers.get("content-type");
  const [clientStream, usageStream] = upstreamRes.body.tee();
  // Fire-and-forget; observability never blocks the data path.
  void (async (): Promise<void> => {
    try {
      const usage = await extractUsageFromStream(usageStream, upstreamContentType);
      const input = (usage?.input_tokens as number | undefined) ?? null;
      const cached =
        (usage?.cache_read_input_tokens as number | undefined) ??
        ((usage?.input_tokens_details as Record<string, unknown> | undefined)?.cached_tokens as
          | number
          | undefined) ??
        null;
      const output = (usage?.output_tokens as number | undefined) ?? null;
      const cacheHitPct =
        input !== null && cached !== null && input > 0
          ? Math.round((cached / input) * 1000) / 10
          : null;
      const costCents = computeCostCents(ctx.model, input, cached, output, ctx.pricingTable);
      const record: UsageRecord = {
        ts: new Date().toISOString(),
        request_id: ctx.requestId,
        model: ctx.model,
        input_tokens: input,
        cached_tokens: cached,
        output_tokens: output,
        cache_hit_pct: cacheHitPct,
        duration_ms: Date.now() - ctx.startedAt,
        status: upstreamRes.status,
        injected: ctx.injected,
        retried_after_rollback: ctx.retriedAfterRollback,
        cost_cents: costCents,
        pricing_table_version: ctx.pricingTable?.version ?? null,
        retried_after_5xx: ctx.retriedAfter5xx,
        worker_session_id: ctx.workerSessionId,
        schema_version: 1,
      };
      log.info("usage_recorded", {
        request_id: ctx.requestId,
        input_tokens: input,
        cached_tokens: cached,
        output_tokens: output,
        cache_hit_pct: cacheHitPct,
        cost_cents: costCents,
      });
      if (ctx.usageLogPath) appendUsageRecord(ctx.usageLogPath, record, ctx.usageLogRotateBytes);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("usage_scan_failed", { request_id: ctx.requestId, detail: msg });
    }
  })();

  return new Response(clientStream, { status: upstreamRes.status, headers: responseHeaders });
}

/**
 * P0-12 Phase 1 (product-readiness 2026-06-09): handles POST
 * /v1/responses by forwarding to LiteLLM's /v1/responses endpoint.
 * No Anthropic-specific transformations (applyInjections, rollback
 * retry) are applied — those would add fields the Azure /responses
 * API rejects. Conservative for Phase 1; Phase 2 can selectively
 * re-introduce injections that make sense for /responses.
 *
 * Same observability (usage extraction, JSONL writing, worker
 * session id annotation, request id headers) as handleMessages —
 * extractUsageFromStream already handles `response.usage` which is
 * what Azure /responses returns in both streaming SSE and
 * whole-body JSON.
 *
 * 5xx retry (T7) is also skipped for the same conservative reason:
 * keep Phase 1 a pure tee-and-log of an unmodified call. Phase 2
 * can add /responses-specific retry once error patterns are
 * characterized.
 */
async function handleResponses(req: Request, config: MiddlewareConfig): Promise<Response> {
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  const safeUrl = redactUrlQuerySecrets(String(req.url));
  log.info("request_received", { request_id: requestId, method: req.method, url: safeUrl });

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error("request_body_read_failed", { request_id: requestId, detail: msg });
    return new Response(`failed to read request body: ${msg}`, {
      status: 400,
      headers: { "x-cost-middleware-request-id": requestId },
    });
  }

  let parsed: Record<string, unknown>;
  try {
    const value = JSON.parse(rawBody) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error("request body must be a JSON object");
    }
    parsed = value as Record<string, unknown>;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error("bad_request", { request_id: requestId, detail: msg });
    return new Response(`bad request: ${msg}`, {
      status: 400,
      headers: { "x-cost-middleware-request-id": requestId },
    });
  }

  const modelAlias = typeof parsed.model === "string" ? parsed.model : null;

  // P1-3-consumer (2026-06-10): handoff summary injection runs even
  // though /v1/responses skips applyInjections — the prepend touches
  // body.instructions (a legitimate OpenAI field), not the cache_key
  // / max_tokens / reasoning fields that Azure /responses rejects.
  // So it's safe to inject here and re-serialize the body before
  // forwarding. When handoffInputDir is unset (the dormant case),
  // this is a no-op and outgoingBody stays exactly equal to rawBody.
  const handoffWsid = extractWorkerSessionId(req);
  const handoffResult = injectHandoffSummary(
    parsed,
    handoffWsid,
    config.handoffInputDir,
    "openai",
  );
  const outgoingBody = handoffResult.injected ? JSON.stringify(parsed) : rawBody;
  log.info("responses_forwarding", {
    request_id: requestId,
    model: modelAlias,
    handoff_summary: handoffResult.injected,
  });

  const upstreamUrl = `${config.litellmBaseUrl}/v1/responses`;
  let upstreamRes: Response;
  try {
    upstreamRes = await forwardOnce(
      upstreamUrl,
      config.upstreamApiKey,
      outgoingBody,
      req.headers,
      config.upstreamTimeoutMs,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const reason =
      e instanceof Error && e.name === "AbortError"
        ? `upstream timeout after ${config.upstreamTimeoutMs}ms`
        : `upstream fetch failed: ${msg}`;
    log.error("upstream_forward_failed", { request_id: requestId, reason });
    return new Response(reason, {
      status: 502,
      headers: { "x-cost-middleware-request-id": requestId },
    });
  }

  // Pass-through non-2xx without rollback (no injections to roll back).
  if (!upstreamRes.ok) {
    const errBody = await upstreamRes.text();
    return new Response(errBody, {
      status: upstreamRes.status,
      headers: {
        "content-type": upstreamRes.headers.get("content-type") ?? "application/json",
        "x-cost-middleware-request-id": requestId,
      },
    });
  }

  const responseHeaders: Record<string, string> = {
    "content-type": upstreamRes.headers.get("content-type") ?? "text/event-stream",
    "cache-control": "no-cache",
    "x-cost-middleware-request-id": requestId,
  };
  const upstreamRequestId =
    upstreamRes.headers.get("x-request-id") ??
    upstreamRes.headers.get("apim-request-id") ??
    "";
  if (upstreamRequestId.length > 0) {
    responseHeaders["x-upstream-request-id"] = upstreamRequestId;
  }

  if (!upstreamRes.body) {
    return new Response(null, { status: upstreamRes.status, headers: responseHeaders });
  }

  const ctx: InflightContext = {
    requestId,
    startedAt,
    model: modelAlias,
    // For /responses, applyInjections is intentionally skipped (Azure
    // /responses rejects the cache_key / max_tokens / reasoning
    // fields that path injects). The only injection that can fire
    // on /v1/responses is handoff_summary — that's the prepend to
    // body.instructions, which is a legitimate OpenAI field.
    injected: {
      prompt_cache_key: false,
      max_output_tokens: false,
      reasoning_effort: false,
      cache_control_system: false,
      cache_control_system_from_string: false,
      cache_control_tools: false,
      handoff_summary: handoffResult.injected,
    },
    retriedAfterRollback: false,
    usageLogPath: config.usageLogPath,
    pricingTable: config.pricingTable,
    retriedAfter5xx: false,
    // P0-12 Phase 3b: extractWorkerSessionId() handles BOTH header
    // (codex/claude/lean) and URL-path (copilot) inputs canonically.
    workerSessionId: extractWorkerSessionId(req),
    usageLogRotateBytes: config.usageLogRotateBytes,
  };

  const upstreamContentType = upstreamRes.headers.get("content-type");
  const [clientStream, usageStream] = upstreamRes.body.tee();
  void (async (): Promise<void> => {
    try {
      const usage = await extractUsageFromStream(usageStream, upstreamContentType);
      const input = (usage?.input_tokens as number | undefined) ?? null;
      const cached =
        (usage?.cache_read_input_tokens as number | undefined) ??
        ((usage?.input_tokens_details as Record<string, unknown> | undefined)?.cached_tokens as
          | number
          | undefined) ??
        null;
      const output = (usage?.output_tokens as number | undefined) ?? null;
      const cacheHitPct =
        input !== null && cached !== null && input > 0
          ? Math.round((cached / input) * 1000) / 10
          : null;
      const costCents = computeCostCents(ctx.model, input, cached, output, ctx.pricingTable);
      const record: UsageRecord = {
        ts: new Date().toISOString(),
        request_id: ctx.requestId,
        model: ctx.model,
        input_tokens: input,
        cached_tokens: cached,
        output_tokens: output,
        cache_hit_pct: cacheHitPct,
        duration_ms: Date.now() - ctx.startedAt,
        status: upstreamRes.status,
        injected: ctx.injected,
        retried_after_rollback: ctx.retriedAfterRollback,
        cost_cents: costCents,
        pricing_table_version: ctx.pricingTable?.version ?? null,
        retried_after_5xx: ctx.retriedAfter5xx,
        worker_session_id: ctx.workerSessionId,
        schema_version: 1,
      };
      log.info("responses_usage_recorded", {
        request_id: ctx.requestId,
        input_tokens: input,
        cached_tokens: cached,
        output_tokens: output,
        cache_hit_pct: cacheHitPct,
        cost_cents: costCents,
      });
      if (ctx.usageLogPath) appendUsageRecord(ctx.usageLogPath, record, ctx.usageLogRotateBytes);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("usage_scan_failed", { request_id: ctx.requestId, detail: msg });
    }
  })();

  return new Response(clientStream, { status: upstreamRes.status, headers: responseHeaders });
}

/**
 * P0-12 Phase 3 (product-readiness 2026-06-09): tests whether the
 * inbound path is one of the /responses route variants we accept.
 *
 * Three patterns codex/copilot may emit, depending on their client
 * library and base_url config:
 *
 *   /v1/responses                       — LiteLLM/OpenAI canonical
 *   /openai/v1/responses                — Azure OpenAI v1 GA API
 *                                         (GA Aug 2025; base_url
 *                                         <endpoint>/openai/v1/)
 *   /openai/deployments/<name>/responses — Azure OpenAI legacy
 *                                         deployment-based; query
 *                                         string carries
 *                                         api-version=<version>
 *
 * P0-12 Phase 3b-copilot adds a worker-session-id-prefixed family
 * because copilot's BYOK env contract has no headers knob — the only
 * way to thread DATACORE_WORKER_SESSION_ID through is to encode it
 * in the base_url path segment. The wrapper sets:
 *   COPILOT_PROVIDER_BASE_URL=<mw>/openai/ws/<session_id>
 * Copilot's Azure-versioned client preserves the path (because it
 * contains "/openai/") and appends /deployments/<name>/responses;
 * extractWorkerSessionId() parses /openai/ws/<sid>/ back out of the
 * inbound path. Patterns added:
 *
 *   /openai/ws/<sid>/v1/responses
 *   /openai/ws/<sid>/deployments/<name>/responses
 *
 * Path-only check — query string handling is left to LiteLLM
 * upstream which strips Azure-specific query params during
 * translation. Exported for unit tests.
 */
export function isResponsesPath(pathname: string): boolean {
  if (pathname === "/v1/responses") return true;
  if (pathname === "/openai/v1/responses") return true;
  // /openai/deployments/<deployment-name>/responses with non-empty
  // segment between deployments/ and /responses. Anchored both ends
  // so we don't match arbitrary paths that happen to contain the
  // substring.
  if (/^\/openai\/deployments\/[^/]+\/responses$/.test(pathname)) return true;
  // P0-12 Phase 3b-copilot: worker-session-id-prefixed variants.
  // <sid> and <deployment-name> must each be non-empty single
  // segments.
  if (/^\/openai\/ws\/[^/]+\/v1\/responses$/.test(pathname)) return true;
  if (/^\/openai\/ws\/[^/]+\/deployments\/[^/]+\/responses$/.test(pathname)) return true;
  // GitHub Copilot CLI >= 1.0.62: its BYOK "azure" provider posts the
  // OpenAI Responses call to <base_url>/responses with the model in the
  // request body, NOT the legacy /deployments/<dep>/responses path. With
  // the copilot-azure wrapper base_url of <mw>/openai (operator-direct)
  // or <mw>/openai/ws/<sid> (bridge-dispatched), the effective path is
  // /openai/responses or /openai/ws/<sid>/responses. Accept both. codex
  // differs: its OpenAI-style provider honors the full base path and uses
  // /openai/v1/responses (matched above), so there is no single shape —
  // the two CLIs build provider URLs differently and the middleware
  // accepts the union. extractWorkerSessionId parses the ws variant.
  if (pathname === "/openai/responses") return true;
  if (/^\/openai\/ws\/[^/]+\/responses$/.test(pathname)) return true;
  return false;
}

/**
 * P0-12 Phase 3b (product-readiness 2026-06-09): single canonical
 * extraction routine for the worker session id, regardless of which
 * wrapper invoked the middleware.
 *
 * Header is preferred (codex via env_http_headers, claude-azure via
 * ANTHROPIC_CUSTOM_HEADERS, lean worker via direct header). URL-path
 * fallback exists for copilot which cannot set custom HTTP headers
 * in its BYOK provider config (the gIo() function in copilot 1.0.60's
 * app.js reads exactly 11 envs and none of them is a headers knob,
 * so the wrapper has to thread the session id through the only
 * config surface copilot exposes — the base_url path).
 *
 * Single function, two input formats, ONE canonical interpretation.
 * Returns null when neither path yields a non-empty value so the
 * orchestrator can distinguish tracked vs untracked traffic the
 * same way it does today.
 *
 * Exported for unit tests.
 */
export function extractWorkerSessionId(req: Request): string | null {
  // Header path (canonical for wrappers that support custom headers).
  const headerVal = req.headers.get("x-datacore-worker-session-id")?.trim();
  if (headerVal) return headerVal;
  // URL-path fallback (copilot via /openai/ws/<sid>/...).
  try {
    const { pathname } = new URL(req.url);
    const match = pathname.match(/^\/openai\/ws\/([^/]+)\//);
    if (match && match[1]) return match[1].trim() || null;
  } catch {
    // Malformed URL — fall through to null.
  }
  return null;
}

export function middlewareHealthPayload(): Record<string, unknown> {
  return {
    component: "datacore-cost-middleware",
    running: true,
    service: "litellm-cost-middleware",
  };
}

type ConcurrencyGate = (handler: () => Promise<Response>) => Promise<Response>;

export function createConcurrencyGate(
  maxConcurrent: number | null,
  maxQueue: number | null,
): ConcurrencyGate {
  if (maxConcurrent === null) {
    return async (handler) => handler();
  }
  let inFlight = 0;
  let queued = 0;
  const waiters: Array<() => void> = [];
  const release = (): void => {
    inFlight -= 1;
    const next = waiters.shift();
    if (next) next();
  };
  return async (handler) => {
    if (inFlight >= maxConcurrent) {
      const queueLimit = maxQueue ?? 0;
      if (queued >= queueLimit) {
        return new Response("cost middleware overloaded", {
          status: 503,
          headers: { "content-type": "text/plain" },
        });
      }
      queued += 1;
      await new Promise<void>((resolve) => {
        waiters.push(() => {
          queued -= 1;
          resolve();
        });
      });
    }
    inFlight += 1;
    try {
      return await handler();
    } finally {
      release();
    }
  };
}

export function createServer(config: MiddlewareConfig): ReturnType<typeof Bun.serve> {
  const gate = createConcurrencyGate(config.maxConcurrentRequests, config.maxQueueDepth);
  return Bun.serve({
    port: config.listenPort,
    async fetch(req): Promise<Response> {
      const url = new URL(req.url);
      if (url.pathname === "/healthz") {
        return Response.json(middlewareHealthPayload(), { status: 200 });
      }
      return gate(async (): Promise<Response> => {
        if (req.method !== "POST") {
          return new Response("Only POST is supported", {
            status: 405,
            headers: { allow: "POST" },
          });
        }
      // P0-12 Phase 1 + Phase 3 (product-readiness 2026-06-09):
      // path routing. /v1/messages keeps existing behavior
      // (handleMessages with Anthropic-specific injections forwarded
      // to upstreamUrl). /responses-family paths (see isResponsesPath
      // for the three variants codex/copilot may emit) route to
      // handleResponses which forwards to ${litellmBaseUrl}/v1/responses
      // — LiteLLM handles the Azure protocol translation regardless
      // of which client-side path variant came in.
      // P0-8 auth gates all matched paths; /healthz stays open.
      const authFailure = checkIncomingAuth(req, config);
      if (authFailure !== null) return authFailure;
      if (url.pathname === "/v1/messages") {
        return handleMessages(req, config);
      }
      if (isResponsesPath(url.pathname)) {
        return handleResponses(req, config);
      }
      // Surface the exact unmatched path so a future client/path
      // mismatch (e.g. a new copilot/codex version changing its URL
      // shape) is diagnosable from the middleware log rather than an
      // opaque client-side "model not found" 404.
      log.warn("unknown_path", { method: req.method, path: url.pathname });
      return new Response(
        JSON.stringify({
          error: {
            type: "not_found",
            message:
              "Unknown path. Supported routes: GET /healthz, POST /v1/messages, " +
              "POST /v1/responses, POST /openai/v1/responses, POST /openai/responses, " +
              "POST /openai/deployments/<deployment>/responses.",
          },
        }),
        {
          status: 404,
          headers: { "content-type": "application/json" },
        },
      );
      });
    },
  });
}

/**
 * P0-8: validates the inbound Authorization header against the
 * configured incoming auth token. When config.incomingAuthToken is
 * null, returns null (auth disabled, accept anything). When set,
 * returns null on match or a 401 Response on mismatch/missing.
 * Exported for unit tests.
 */
export function checkIncomingAuth(
  req: Request,
  config: Pick<MiddlewareConfig, "incomingAuthToken">,
): Response | null {
  if (config.incomingAuthToken === null) return null;
  const header = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${config.incomingAuthToken}`;
  if (header !== expected) {
    return new Response(
      JSON.stringify({
        error: {
          type: "unauthorized",
          message:
            "Missing or invalid Authorization header. The cost middleware requires " +
            "Authorization: Bearer <DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN> on POST /v1/messages.",
        },
      }),
      {
        status: 401,
        headers: {
          "content-type": "application/json",
          "www-authenticate": 'Bearer realm="datacore-cost-middleware"',
        },
      },
    );
  }
  return null;
}

/**
 * Writes the current process's PID to a state-dir-relative file so
 * stop-cost-middleware.ts can SIGTERM the right process. Mirrors
 * the host-worker-bridge sidecar lifecycle: stateDir/cost-middleware.pid
 * holds the PID; the file is removed on graceful shutdown. Skipped
 * when DATACORE_COST_MIDDLEWARE_STATE_DIR is unset (the middleware
 * is being launched standalone, e.g. by a developer in foreground).
 */
export const COST_MIDDLEWARE_PID_FILE_NAME = "cost-middleware.pid";

export function writePidFile(stateDir: string): string {
  if (!existsSync(stateDir)) mkdirSync(stateDir, { recursive: true });
  const pidFile = join(stateDir, COST_MIDDLEWARE_PID_FILE_NAME);
  writeFileSync(pidFile, `${process.pid}\n`, "utf8");
  return pidFile;
}

export function removePidFile(pidFile: string): void {
  try {
    rmSync(pidFile, { force: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error("pid_file_remove_failed", { path: pidFile, detail: msg });
  }
}

/**
 * Daemon entrypoint. Starts the middleware server and stays resident;
 * the returned promise never resolves — shutdown happens via the
 * SIGTERM/SIGINT handlers calling process.exit after the drain window.
 * Exported (rather than inline under import.meta.main) so the
 * package-root executable entrypoint and the deploy-side shim share
 * one implementation, per the repo's exports convention.
 */
export async function main(): Promise<number> {
  const config = loadConfig();
  const server = createServer(config);
  log.info("listening", {
    listen_port: config.listenPort,
    upstream_url: redactUrlQuerySecrets(config.upstreamUrl),
  });

  const pidFile = config.stateDir ? writePidFile(config.stateDir) : null;
  if (pidFile) log.info("pid_file_written", { path: pidFile });

  const shutdown = async (signal: string): Promise<void> => {
    log.info("shutdown_signal_received", { signal });
    server.stop();
    // Give in-flight requests up to 5s to finish before exit.
    await new Promise((resolve) => setTimeout(resolve, 5000));
    if (pidFile) removePidFile(pidFile);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  return await new Promise<number>(() => {
    // Intentionally unresolved: the server keeps the event loop alive
    // and the signal handlers own process exit.
  });
}

if (import.meta.main) {
  process.exit(await main());
}
