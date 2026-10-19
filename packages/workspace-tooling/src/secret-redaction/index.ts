/**
 * Secret redaction for structured logs and operator-facing diagnostics.
 *
 * P3-2: sidecar stack logs must not persist env secrets, bearer tokens,
 * or URL query credentials even when callers pass them in log context.
 */

import { isObjectRecord } from "@datacore/lifecycle-vocabulary";

export const LOG_REDACTION_TAG = "<REDACTED-secret>";

/** Env vars whose non-empty values are scrubbed from log strings and objects. */
export const LOG_SECRET_ENV_KEYS: readonly string[] = [
  "DATACORE_AZURE_OPENAI_API_KEY",
  "DATACORE_AZURE_OPENAI_GPT55_API_KEY",
  "AZURE_AI_FOUNDRY_API_KEY",
  "DATACORE_LITELLM_API_KEY",
  "DATACORE_LEAN_WORKER_API_KEY",
  "DATACORE_COST_MIDDLEWARE_INCOMING_TOKEN",
  "DATACORE_HTTP_API_KEY",
  "DATACORE_WORKER_BRIDGE_TOKEN",
  "DATACORE_RUNTIME_BEARER_TOKEN",
  "WORKER_RUNTIME_TOKEN",
  "ANTHROPIC_API_KEY",
  "POSTGRES_PASSWORD",
  "DATACORE_RUNTIME_TOKEN",
  "CLAUDE_CODE_TOKEN",
];

const SENSITIVE_FIELD_NAMES = new Set([
  "authorization",
  "api_key",
  "apikey",
  "x-api-key",
  "token",
  "password",
  "secret",
  "bearer",
  "upstream_api_key",
  "incoming_auth_token",
]);

const URL_SECRET_QUERY_RE =
  /([?&])((?:api[-_]?key|(?:access|refresh|id)[_-]?token|token|client[_-]?secret|secret|password|authorization|credential|email))=[^&]*/gi;

const BEARER_TOKEN_RE = /Bearer\s+\S+/gi;

const MAX_REDACT_DEPTH = 8;

export function collectLogSecretsFromEnv(env: NodeJS.ProcessEnv = process.env): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of LOG_SECRET_ENV_KEYS) {
    const value = env[key];
    if (typeof value === "string" && value.length > 0 && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

export function redactUrlQuerySecrets(url: string): string {
  return url.replace(URL_SECRET_QUERY_RE, "$1$2=<REDACTED>");
}

export function redactBearerTokens(text: string): string {
  return text.replace(BEARER_TOKEN_RE, `Bearer ${LOG_REDACTION_TAG}`);
}

export function redactLiteralSecrets(text: string, secrets: readonly string[]): string {
  let out = redactBearerTokens(text);
  out = redactUrlQuerySecrets(out);
  for (const secret of secrets) {
    if (secret.length === 0) continue;
    out = out.replaceAll(secret, LOG_REDACTION_TAG);
  }
  return out;
}

function isSensitiveFieldName(name: string): boolean {
  const normalized = name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/-/g, "_");
  return (
    SENSITIVE_FIELD_NAMES.has(normalized) ||
    normalized.startsWith("authorization") ||
    ["_token", "_secret", "_password", "_api_key"].some((suffix) =>
      normalized.endsWith(suffix),
    )
  );
}

export function redactLogValue(
  value: Readonly<Record<string, unknown>>,
  secrets: readonly string[],
): Record<string, unknown>;
export function redactLogValue(
  value: unknown,
  secrets: readonly string[],
  depth?: number,
): unknown;
export function redactLogValue(
  value: unknown,
  secrets: readonly string[],
  depth = 0,
): unknown {
  if (depth > MAX_REDACT_DEPTH) {
    return LOG_REDACTION_TAG;
  }
  if (typeof value === "string") {
    return redactLiteralSecrets(value, secrets);
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => redactLogValue(entry, secrets, depth + 1));
  }
  if (isObjectRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (isSensitiveFieldName(key)) {
        out[key] = LOG_REDACTION_TAG;
      } else {
        out[key] = redactLogValue(entry, secrets, depth + 1);
      }
    }
    return out;
  }
  return LOG_REDACTION_TAG;
}
