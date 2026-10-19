import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { readOptionalString as readTrimmedOptionalString } from "@datacore/lifecycle-vocabulary";
import {
  normalizeOptionalRuntimeCaCertPath,
  parseAbsoluteHttpUrl,
  parseRuntimeUrl,
  readOptionalPositiveInteger,
  readRequiredConfigString as readRequiredString,
} from "@datacore/runtime-client/config";

import { ConfigurationError } from "@datacore/runtime-client";

export interface MockProviderSettings {
  readonly adapter: "mock";
}

export interface OpenAiCompatibleProviderSettings {
  readonly adapter: "openai-compatible";
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly requestPath: string;
  readonly timeoutMs: number;
}

export type GatewayProviderSettings =
  | MockProviderSettings
  | OpenAiCompatibleProviderSettings;

export interface GatewayConfig {
  readonly auditRetryAttempts: number;
  readonly auditRetryDelayMs: number;
  readonly gatewayAgentId: string;
  readonly httpPort: number;
  readonly policyJson?: string;
  readonly policyPath?: string;
  readonly provider: GatewayProviderSettings;
  readonly runtimeAuthCacheMaxEntries: number;
  readonly runtimeAuthCacheTtlMs: number;
  readonly runtimeBearerToken: string;
  readonly runtimeCaCertPath?: string;
  readonly runtimeUrl: string;
}

function normalizePolicyPath(value: string): string {
  const resolvedPath = resolvePath(value);
  try {
    const content = readFileSync(resolvedPath, "utf8");
    if (!content.trim()) {
      throw new Error("empty file");
    }
  } catch {
    throw new ConfigurationError(
      "DATACORE_GATEWAY_POLICY_PATH must point to a readable non-empty JSON file.",
    );
  }
  return resolvedPath;
}

function readPolicySource(env: NodeJS.ProcessEnv): Pick<GatewayConfig, "policyJson" | "policyPath"> {
  const inlinePolicy = readTrimmedOptionalString(env.DATACORE_GATEWAY_POLICY_JSON);
  const policyPath = readTrimmedOptionalString(env.DATACORE_GATEWAY_POLICY_PATH);
  if (inlinePolicy && policyPath) {
    throw new ConfigurationError("Set only one of DATACORE_GATEWAY_POLICY_JSON or DATACORE_GATEWAY_POLICY_PATH.");
  }
  if (inlinePolicy) {
    return { policyJson: inlinePolicy };
  }
  if (policyPath) {
    return { policyPath: normalizePolicyPath(policyPath) };
  }
  throw new ConfigurationError("DATACORE_GATEWAY_POLICY_JSON or DATACORE_GATEWAY_POLICY_PATH is required.");
}

function normalizeProviderRequestPath(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith("/")) {
    throw new ConfigurationError(
      "DATACORE_GATEWAY_PROVIDER_REQUEST_PATH must start with '/'.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(`http://provider.invalid${trimmed}`);
  } catch {
    throw new ConfigurationError(
      "DATACORE_GATEWAY_PROVIDER_REQUEST_PATH must be a valid URL path.",
    );
  }

  return `${parsed.pathname}${parsed.search}`;
}

function readProviderSettings(env: NodeJS.ProcessEnv): GatewayProviderSettings {
  const raw = env.DATACORE_GATEWAY_PROVIDER_ADAPTER?.trim();
  if (!raw || raw === "mock") {
    return {
      adapter: "mock",
    };
  }
  if (raw === "openai-compatible") {
    return {
      adapter: "openai-compatible",
      apiKey: readRequiredString(env, "DATACORE_GATEWAY_PROVIDER_API_KEY"),
      baseUrl: parseAbsoluteHttpUrl(
        readRequiredString(env, "DATACORE_GATEWAY_PROVIDER_BASE_URL"),
        "DATACORE_GATEWAY_PROVIDER_BASE_URL",
      ),
      requestPath: normalizeProviderRequestPath(
        env.DATACORE_GATEWAY_PROVIDER_REQUEST_PATH?.trim() || "/v1/chat/completions",
      ),
      timeoutMs: readOptionalPositiveInteger(env, "DATACORE_GATEWAY_PROVIDER_TIMEOUT_MS", 30_000),
    };
  }
  throw new ConfigurationError(
    "DATACORE_GATEWAY_PROVIDER_ADAPTER must be 'mock' or 'openai-compatible'.",
  );
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const runtimeUrl = parseRuntimeUrl(readRequiredString(env, "DATACORE_RUNTIME_URL"));
  const policySource = readPolicySource(env);
  return {
    auditRetryAttempts: readOptionalPositiveInteger(
      env,
      "DATACORE_GATEWAY_AUDIT_RETRY_ATTEMPTS",
      3,
    ),
    auditRetryDelayMs:
      readOptionalPositiveInteger(env, "DATACORE_GATEWAY_AUDIT_RETRY_DELAY_MS", 200),
    gatewayAgentId: readRequiredString(env, "DATACORE_GATEWAY_AGENT_ID"),
    httpPort: readOptionalPositiveInteger(env, "DATACORE_HTTP_PORT", 4210),
    ...policySource,
    provider: readProviderSettings(env),
    runtimeAuthCacheMaxEntries: readOptionalPositiveInteger(
      env,
      "DATACORE_GATEWAY_AUTH_CACHE_MAX_ENTRIES",
      256,
    ),
    runtimeAuthCacheTtlMs:
      readOptionalPositiveInteger(env, "DATACORE_GATEWAY_AUTH_CACHE_TTL_SECONDS", 30) * 1000,
    runtimeBearerToken: readRequiredString(env, "DATACORE_RUNTIME_BEARER_TOKEN"),
    runtimeCaCertPath: normalizeOptionalRuntimeCaCertPath(
      runtimeUrl,
      readTrimmedOptionalString(env.DATACORE_RUNTIME_CA_CERT_PATH),
    ),
    runtimeUrl,
  };
}
