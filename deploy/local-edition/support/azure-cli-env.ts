// Generates the optional Azure CLI and LiteLLM environment.
import { chmodSync, writeFileSync } from "node:fs";
import readline from "node:readline/promises";
import { readEnvFileWithOrderOrEmpty } from "@datacore/workspace-tooling/env-file";
import { DEFAULT_LOCAL_MCP_SERVER_NAME } from "./local-bundle-paths";

const azureEnvKeys = [
  "DATACORE_AZURE_OPENAI_ENDPOINT",
  "DATACORE_AZURE_OPENAI_API_VERSION",
  "DATACORE_AZURE_OPENAI_API_KEY",
  "DATACORE_AZURE_OPENAI_GPT55_ENDPOINT",
  "DATACORE_AZURE_OPENAI_GPT55_API_KEY",
  "DATACORE_AZURE_MCP_SERVER_NAME",
  // The optional Local Edition LiteLLM profile reads these derived
  // values; built-in official CLI workers use native provider logins.
  "DATACORE_LITELLM_BASE_URL",
  "DATACORE_LITELLM_API_KEY",
  // Cost-middleware URLs are derived from the same LiteLLM and middleware
  // ports so a manually configured Local Edition client can route through it.
  "DATACORE_LITELLM_UPSTREAM_URL",
  "DATACORE_COST_MIDDLEWARE_URL",
  "DATACORE_PROMPT_CACHE_KEY_PREFIX",
  "DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS",
  "DATACORE_LITELLM_DEFAULT_REASONING_EFFORT",
  "DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS",
  "DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS",
];

function normalizeEndpoint(value: string): string {
  let normalized = value.trim();
  if (!normalized) return "";
  if (!normalized.startsWith("http://") && !normalized.startsWith("https://")) normalized = `https://${normalized}`;
  return normalized.replace(/\/+$/, "");
}

function requirePairedOptionalValues(firstKey: string, firstValue: string, secondKey: string, secondValue: string): void {
  const hasFirst = firstValue.trim().length > 0;
  const hasSecond = secondValue.trim().length > 0;
  if (hasFirst === hasSecond) return;
  throw new Error(`${firstKey} and ${secondKey} must be set together.`);
}

async function ask(prompt: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(prompt)).trim();
  } finally {
    rl.close();
  }
}

/**
 * Azure credentials are only reachable through the LiteLLM proxy, and that
 * proxy is opt-in (DATACORE_LOCAL_ENABLE_LITELLM=1). Requiring the credentials
 * unconditionally would make the proxy optional in name only: official CLI
 * workers authenticate with the operator's own subscription and do not
 * traverse Azure, so the default install must not require Azure secrets.
 *
 * `required` therefore tracks whether LiteLLM is actually enabled. When it is
 * not, absent credentials are recorded as empty rather than prompted for or
 * thrown on. When enabled, missing Azure inputs fail loudly because a proxy
 * without provider credentials is a broken install, not a limited one.
 */
export async function ensureAzureCliEnv(
  path: string,
  env = process.env,
  options: { readonly required?: boolean } = {},
): Promise<void> {
  const required = options.required ?? true;
  const parsed = readEnvFileWithOrderOrEmpty(path);
  let endpoint = parsed.values.DATACORE_AZURE_OPENAI_ENDPOINT?.trim() ?? "";
  let apiKey = parsed.values.DATACORE_AZURE_OPENAI_API_KEY?.trim() ?? "";

  if (!endpoint) {
    endpoint = env.DATACORE_AZURE_OPENAI_ENDPOINT?.trim() ?? "";
    while (!endpoint && required && process.stdin.isTTY) endpoint = normalizeEndpoint(await ask("Azure OpenAI endpoint URL (for example https://<name>.cognitiveservices.azure.com): "));
    if (!endpoint && required) throw new Error("Missing DATACORE_AZURE_OPENAI_ENDPOINT. Re-run interactively or export it before install.");
  }
  parsed.values.DATACORE_AZURE_OPENAI_ENDPOINT = endpoint ? normalizeEndpoint(endpoint) : "";

  if (!apiKey) {
    apiKey = env.DATACORE_AZURE_OPENAI_API_KEY?.trim() ?? "";
    while (!apiKey && required && process.stdin.isTTY) apiKey = (await ask("Azure OpenAI API key: ")).trim();
    if (!apiKey && required) throw new Error("Missing DATACORE_AZURE_OPENAI_API_KEY. Re-run interactively or export it before install.");
  }
  parsed.values.DATACORE_AZURE_OPENAI_API_KEY = apiKey;

  let gpt55Endpoint = parsed.values.DATACORE_AZURE_OPENAI_GPT55_ENDPOINT?.trim() ?? "";
  let gpt55ApiKey = parsed.values.DATACORE_AZURE_OPENAI_GPT55_API_KEY?.trim() ?? "";
  if (!gpt55Endpoint) gpt55Endpoint = env.DATACORE_AZURE_OPENAI_GPT55_ENDPOINT?.trim() ?? "";
  if (!gpt55ApiKey) gpt55ApiKey = env.DATACORE_AZURE_OPENAI_GPT55_API_KEY?.trim() ?? "";
  const normalizedGpt55Endpoint = normalizeEndpoint(gpt55Endpoint);
  requirePairedOptionalValues(
    "DATACORE_AZURE_OPENAI_GPT55_ENDPOINT",
    normalizedGpt55Endpoint,
    "DATACORE_AZURE_OPENAI_GPT55_API_KEY",
    gpt55ApiKey,
  );
  parsed.values.DATACORE_AZURE_OPENAI_GPT55_ENDPOINT = normalizedGpt55Endpoint;
  parsed.values.DATACORE_AZURE_OPENAI_GPT55_API_KEY = gpt55ApiKey;

  // The optional Local Edition LiteLLM profile needs an Azure API version;
  // default-off installs can leave it blank because official CLI workers use
  // their own provider login and do not traverse this proxy.
  const apiVersion = parsed.values.DATACORE_AZURE_OPENAI_API_VERSION?.trim()
    || env.DATACORE_AZURE_OPENAI_API_VERSION?.trim()
    || "";
  if (!apiVersion && required) {
    throw new Error("Missing DATACORE_AZURE_OPENAI_API_VERSION. Copy deploy/local-edition/azure-cli.env.example or export it before enabling LiteLLM.");
  }
  parsed.values.DATACORE_AZURE_OPENAI_API_VERSION = apiVersion;
  parsed.values.DATACORE_AZURE_MCP_SERVER_NAME =
    parsed.values.DATACORE_AZURE_MCP_SERVER_NAME?.trim()
    || env.DATACORE_AZURE_MCP_SERVER_NAME?.trim()
    || DEFAULT_LOCAL_MCP_SERVER_NAME;

  // Derive the Local Edition LiteLLM endpoint and master key for clients
  // explicitly configured to use the optional proxy profile. The endpoint
  // is operator-overridable post-install (for example, to use another
  // compatible proxy); the default targets this bundle's compose service.
  if (!parsed.values.DATACORE_LITELLM_BASE_URL?.trim()) {
    const port = env.DATACORE_LITELLM_PORT?.trim();
    if (!port) {
      throw new Error("Missing DATACORE_LITELLM_PORT. Copy deploy/local-edition/.env.example or export it before install.");
    }
    parsed.values.DATACORE_LITELLM_BASE_URL = `http://127.0.0.1:${port}`;
  }
  if (!parsed.values.DATACORE_LITELLM_API_KEY?.trim()) {
    parsed.values.DATACORE_LITELLM_API_KEY = env.DATACORE_LITELLM_MASTER_KEY?.trim() ?? "";
  }

  // Release 0.1.53: cost-optimization middleware wiring. Derive
  // UPSTREAM_URL + MIDDLEWARE_URL from the same DATACORE_LITELLM_PORT
  // + DATACORE_COST_MIDDLEWARE_PORT the operator sees in .env, so the
  // three URLs stay in sync. The forward-slash suffix /v1/messages is
  // the Anthropic-protocol endpoint LiteLLM exposes and the middleware
  // forwards to — keeping it inside the install (not the middleware)
  // means the middleware accepts any operator override URL verbatim,
  // including external proxies (OpenRouter, custom) that may live at
  // a different path.
  if (!parsed.values.DATACORE_LITELLM_UPSTREAM_URL?.trim()) {
    const port = env.DATACORE_LITELLM_PORT?.trim();
    if (!port) {
      throw new Error("Missing DATACORE_LITELLM_PORT. Copy deploy/local-edition/.env.example or export it before install.");
    }
    parsed.values.DATACORE_LITELLM_UPSTREAM_URL = `http://127.0.0.1:${port}/v1/messages`;
  }
  if (!parsed.values.DATACORE_COST_MIDDLEWARE_URL?.trim()) {
    const middlewarePort = env.DATACORE_COST_MIDDLEWARE_PORT?.trim();
    if (!middlewarePort) {
      throw new Error("Missing DATACORE_COST_MIDDLEWARE_PORT. Copy deploy/local-edition/.env.example or export it before install (added in 0.1.53; existing .env files may need DATACORE_COST_MIDDLEWARE_PORT=44100 appended).");
    }
    parsed.values.DATACORE_COST_MIDDLEWARE_URL = `http://127.0.0.1:${middlewarePort}`;
  }
  if (!parsed.values.DATACORE_PROMPT_CACHE_KEY_PREFIX?.trim()) {
    const prefix = env.DATACORE_PROMPT_CACHE_KEY_PREFIX?.trim();
    if (!prefix) {
      throw new Error("Missing DATACORE_PROMPT_CACHE_KEY_PREFIX. Copy deploy/local-edition/.env.example or export it before install.");
    }
    parsed.values.DATACORE_PROMPT_CACHE_KEY_PREFIX = prefix;
  }
  if (!parsed.values.DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS?.trim()) {
    const maxOutput = env.DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS?.trim();
    if (!maxOutput) {
      throw new Error("Missing DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS. Copy deploy/local-edition/.env.example or export it before install.");
    }
    parsed.values.DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS = maxOutput;
  }
  if (!parsed.values.DATACORE_LITELLM_DEFAULT_REASONING_EFFORT?.trim()) {
    const effort = env.DATACORE_LITELLM_DEFAULT_REASONING_EFFORT?.trim();
    if (!effort) {
      throw new Error("Missing DATACORE_LITELLM_DEFAULT_REASONING_EFFORT. Copy deploy/local-edition/.env.example or export it before install.");
    }
    parsed.values.DATACORE_LITELLM_DEFAULT_REASONING_EFFORT = effort;
  }
  if (!parsed.values.DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS?.trim()) {
    const timeoutMs = env.DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS?.trim();
    if (!timeoutMs) {
      throw new Error("Missing DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS. Copy deploy/local-edition/.env.example or export it before install.");
    }
    parsed.values.DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS = timeoutMs;
  }
  if (!parsed.values.DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS?.trim()) {
    // T7 (0.1.57) — pass through from .env if the operator hasn't
    // set it explicitly in azure-cli.env. No hardcoded default;
    // missing both surfaces a clear remediation message.
    const backoffMs = env.DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS?.trim();
    if (!backoffMs) {
      throw new Error("Missing DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS. Copy deploy/local-edition/.env.example or export it before install.");
    }
    parsed.values.DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS = backoffMs;
  }
  writeFileSync(path, `${azureEnvKeys.map((key) => `${key}=${parsed.values[key] ?? ""}`).join("\n")}\n`, "utf8");
  chmodSync(path, 0o600);
}
