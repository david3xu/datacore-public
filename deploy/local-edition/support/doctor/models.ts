import { existsSync } from "node:fs";
import { join } from "node:path";
import { readShellEnvFileOrEmpty } from "@datacore/workspace-tooling/env-file";
import { AZURE_MODEL_ALIASES } from "@datacore/platform-contracts/ai-worker-catalog";
import { defaultRunner, type CommandRunner } from "../local-process";
import type { CheckResult, HttpFetch } from "./types";
import { defaultHttpFetch } from "./http";

/**
 * LiteLLM proxy health check for the optional Local Edition profile.
 * Built-in official CLI workers use native provider logins and bypass it.
 *
 * Hits the LiteLLM /health/liveliness endpoint (LiteLLM's own probe
 * that succeeds when the proxy process is up but does NOT require any
 * Azure round-trip — that's checked by /health, which is slower and
 * exercises every backend on every call; we keep doctor fast).
 *
 * Treats a missing/blank DATACORE_LITELLM_BASE_URL as an explicit
 * skip rather than a fail: an operator who has opted into using a
 * remote Anthropic-compatible proxy will set the URL but may not run
 * the in-bundle docker container. The skip path is visible in the
 * doctor report so the bypass is never silent.
 */
export function checkLitellmHealth(spec: {
  readonly bundleDir: string;
  readonly runner?: CommandRunner;
}): CheckResult {
  const runner = spec.runner ?? defaultRunner;
  const envPath = join(spec.bundleDir, "generated/azure-cli.env");
  if (!litellmProfileEnabled(spec.bundleDir)) {
    return {
      name: "litellm_health:reachability",
      status: "skip",
      detail: "LiteLLM profile is disabled (DATACORE_LOCAL_ENABLE_LITELLM is not 1); nothing is expected to be listening.",
    };
  }
  if (!existsSync(envPath)) {
    return {
      name: "litellm_health:reachability",
      status: "skip",
      detail: `azure-cli.env not found at ${envPath}; ensureAzureCliEnv has not run yet`,
    };
  }
  const env = readShellEnvFileOrEmpty(envPath);
  const baseUrl = env.DATACORE_LITELLM_BASE_URL?.trim() ?? "";
  if (!baseUrl) {
    return {
      name: "litellm_health:reachability",
      status: "skip",
      detail: "LiteLLM profile is enabled, but DATACORE_LITELLM_BASE_URL is not configured.",
    };
  }
  // Hit /health/liveliness; LiteLLM returns 200 with a JSON status
  // payload when the proxy is up. We treat any non-zero exit from
  // curl as a failure (network unreachable, connection refused, 500,
  // etc.) since each of these matches a state operators will care
  // about.
  const result = runner("curl", ["-fsS", "--max-time", "3", `${baseUrl}/health/liveliness`]);
  if (result.status !== 0) {
    return {
      name: "litellm_health:reachability",
      status: "fail",
      detail: `LiteLLM /health/liveliness at ${baseUrl} did not respond (curl exit ${result.status}). If you have not started the in-bundle docker-compose litellm service yet, run start-datacore-local.sh; if you are using an external Anthropic-compatible proxy, check it is reachable.`,
    };
  }
  return {
    name: "litellm_health:reachability",
    status: "ok",
    detail: `LiteLLM /health/liveliness at ${baseUrl} responded`,
  };
}

// Env var, not a flag: this check runs unattended as part of doctor, so
// there is no CLI surface to attach a flag to. Comma-separated; overrides
// the full catalog default. Named DATACORE_FOUNDRY_PROBE_ALIASES rather
// than reusing an existing var, since none of the existing ones mean
// "which aliases to probe" specifically.
const FOUNDRY_PROBE_ALIASES_VAR = "DATACORE_FOUNDRY_PROBE_ALIASES";

const FOUNDRY_PROBE_PROMPT = "Reply with exactly one word: ok";

const FOUNDRY_PROBE_MAX_TOKENS = 8;

/**
 * Whether the LiteLLM profile is enabled for this install.
 *
 * LiteLLM sits behind an opt-in compose profile and is off by default, because
 * every worker family is provider:direct on a subscription and never traverses
 * it. ensureAzureCliEnv still derives DATACORE_LITELLM_BASE_URL from the port on
 * every install, so the URL being present says nothing about whether anything is
 * listening. Without this the two LiteLLM checks fail on every default install,
 * reporting a broken service where there is deliberately no service.
 */
function litellmProfileEnabled(bundleDir: string): boolean {
  try {
    return (readShellEnvFileOrEmpty(join(bundleDir, ".env")).DATACORE_LOCAL_ENABLE_LITELLM ?? "").trim() === "1";
  } catch {
    return false;
  }
}

export async function checkFoundryModelProbe(spec: {
  readonly bundleDir: string;
  readonly aliases?: readonly string[];
  readonly httpFetch?: HttpFetch;
}): Promise<CheckResult[]> {
  const httpFetch = spec.httpFetch ?? defaultHttpFetch;
  if (!litellmProfileEnabled(spec.bundleDir)) {
    return [
      {
        name: "foundry_model_probe:reachability",
        status: "skip",
        detail: "LiteLLM profile is disabled (DATACORE_LOCAL_ENABLE_LITELLM is not 1); there is no proxy to probe.",
      },
    ];
  }
  const envPath = join(spec.bundleDir, "generated/azure-cli.env");
  if (!existsSync(envPath)) {
    return [
      {
        name: "foundry_model_probe:reachability",
        status: "skip",
        detail: `azure-cli.env not found at ${envPath}; ensureAzureCliEnv has not run yet`,
      },
    ];
  }
  const env = readShellEnvFileOrEmpty(envPath);
  const baseUrl = env.DATACORE_LITELLM_BASE_URL?.trim() ?? "";
  if (!baseUrl) {
    return [
      {
        name: "foundry_model_probe:reachability",
        status: "skip",
        detail: "LiteLLM profile is enabled, but DATACORE_LITELLM_BASE_URL is not configured.",
      },
    ];
  }
  // generated/azure-cli.env stores the proxy credential as
  // DATACORE_LITELLM_API_KEY -- ensureAzureCliEnv derives it from the bundle
  // .env's DATACORE_LITELLM_MASTER_KEY and writes it under the _API_KEY name
  // (azure-cli-env.ts). Reading only _MASTER_KEY made this check fail on every
  // install, old and new, because that name is never written to this file.
  // _MASTER_KEY is still accepted so an operator-populated file keeps working.
  const masterKey = env.DATACORE_LITELLM_API_KEY?.trim() || env.DATACORE_LITELLM_MASTER_KEY?.trim() || "";
  if (!masterKey) {
    return [
      {
        name: "foundry_model_probe:reachability",
        status: "fail",
        detail: "Neither DATACORE_LITELLM_API_KEY nor DATACORE_LITELLM_MASTER_KEY set; cannot authenticate to the LiteLLM proxy to run a completion probe.",
      },
    ];
  }

  const override = env[FOUNDRY_PROBE_ALIASES_VAR]?.trim();
  const aliases =
    spec.aliases ??
    (override
      ? override
          .split(",")
          .map((alias) => alias.trim())
          .filter(Boolean)
      : AZURE_MODEL_ALIASES);

  const results: CheckResult[] = [];
  for (const alias of aliases) {
    results.push(await probeFoundryModelAlias({ baseUrl, masterKey, alias, httpFetch }));
  }
  return results;
}

async function probeFoundryModelAlias(args: {
  readonly baseUrl: string;
  readonly masterKey: string;
  readonly alias: string;
  readonly httpFetch: HttpFetch;
}): Promise<CheckResult> {
  const name = `foundry_model_probe:${args.alias}`;
  let response: { status: number; body: string };
  try {
    response = await args.httpFetch(`${args.baseUrl}/v1/chat/completions`, {
      method: "POST",
      timeoutMs: 15000,
      headers: {
        Authorization: `Bearer ${args.masterKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: args.alias,
        messages: [{ role: "user", content: FOUNDRY_PROBE_PROMPT }],
        max_tokens: FOUNDRY_PROBE_MAX_TOKENS,
      }),
    });
  } catch (error) {
    return {
      name,
      status: "fail",
      detail: `request to ${args.baseUrl}/v1/chat/completions for ${args.alias} failed before a response arrived: ${(error as Error).message}`,
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      name,
      status: "fail",
      detail: `auth rejected (HTTP ${response.status}) probing ${args.alias}: ${response.body.slice(0, 500)}`,
      remediation: "check DATACORE_LITELLM_MASTER_KEY and the Azure API key LiteLLM is configured with",
    };
  }
  if (response.status === 404) {
    return {
      name,
      status: "fail",
      detail: `${args.alias} did not resolve (HTTP 404): ${response.body.slice(0, 500)}`,
      remediation: "the alias is not in the LiteLLM model list, or the underlying Azure deployment does not exist -- check ai-worker-catalog.ts against `az cognitiveservices account deployment list`",
    };
  }
  if (response.status === 429) {
    return {
      name,
      status: "fail",
      detail: `quota exhausted (HTTP 429) probing ${args.alias}: ${response.body.slice(0, 500)}`,
      remediation: "check the deployment's capacity/rate limit in the Azure portal",
    };
  }
  if (response.status !== 200) {
    return {
      name,
      status: "fail",
      detail: `unexpected HTTP ${response.status} probing ${args.alias}: ${response.body.slice(0, 500)}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(response.body);
  } catch (error) {
    return {
      name,
      status: "fail",
      detail: `${args.alias} returned 200 with a body that is not valid JSON: ${(error as Error).message}`,
    };
  }
  const choices = (parsed as { choices?: unknown }).choices;
  const firstMessage = Array.isArray(choices) ? (choices[0] as { message?: { content?: unknown } } | undefined)?.message : undefined;
  if (!firstMessage || typeof firstMessage.content !== "string") {
    return {
      name,
      status: "fail",
      detail: `${args.alias} returned 200 but the response is not a well-formed chat completion (missing choices[0].message.content): ${response.body.slice(0, 500)}`,
    };
  }

  return {
    name,
    status: "ok",
    detail: `${args.alias} returned a well-formed completion`,
  };
}
