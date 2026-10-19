#!/usr/bin/env bun
//
// Phase C.2: generate the LiteLLM proxy config from the AI worker
// catalog at install time. Single Source of Truth discipline:
//
//   AI worker catalog (packages/platform-contracts/src/ai-worker-catalog.ts)
//     -> AZURE_MODEL_DEPLOYMENTS  (alias -> Azure deployment name)
//     -> claude family's modelAliases (which alias subset claude-azure supports)
//
// is canonical. This module reads those tables and emits
//
//   generated/litellm-config.yaml
//
// as derived state. The operator never hand-edits the YAML; running
// install regenerates it from the current catalog, so a catalog
// correction release (like 0.1.42) automatically reshapes the proxy
// config on the next install.
//
// What we DON'T do here, by design:
//   - read or merge any prior generated/litellm-config.yaml (catalog wins
//     unconditionally; operator-side intent belongs in the catalog or in
//     an explicit operator override env, never in derived YAML)
//   - hardcode a model list (every alias and deployment goes through
//     AZURE_MODEL_DEPLOYMENTS and the AI worker catalog imports)
//   - bake the Azure endpoint or API key into the YAML (they reach
//     LiteLLM via container env vars resolved at runtime)
//   - bake a port number (the proxy port lives in DATACORE_LITELLM_PORT;
//     LiteLLM picks it up from --port at startup, not from the config)
//
// The output is a self-contained YAML that the LiteLLM container at
// `ghcr.io/berriai/litellm:main-stable` (configured via DATACORE_LITELLM_IMAGE)
// consumes via its `--config /app/config.yaml` flag.

import { writeFileSync } from "node:fs";
import { readShellEnvFileOrEmpty } from "@datacore/workspace-tooling/env-file";
import {
  AZURE_MODEL_ALIASES,
  AZURE_MODEL_DEPLOYMENTS,
} from "@datacore/platform-contracts/ai-worker-catalog";

interface ModelListEntry {
  readonly modelName: string;
  readonly azureDeployment: string;
}

/**
 * Returns the deduplicated, deterministically-ordered list of (alias,
 * deployment) pairs the LiteLLM proxy must expose.
 *
 * The proxy fronts EVERY deployed Azure model, not just claude-azure's
 * subset: claude-azure reaches LiteLLM via /v1/messages, and (since
 * P0-12 Phase 1) codex-azure and copilot-azure reach it via the cost
 * middleware's /v1/responses forward. copilot-azure can dispatch the
 * full AZURE_MODEL_ALIASES set (including azure-gpt-5.5, the review
 * lane model), so the model_list is sourced from AZURE_MODEL_ALIASES —
 * the canonical deployed-alias set — rather than any single family's
 * subset. A model missing here 404s for the wrapper that requests it.
 */
export function litellmModelListFromCatalog(): readonly ModelListEntry[] {
  const seen = new Set<string>();
  const entries: ModelListEntry[] = [];
  for (const alias of AZURE_MODEL_ALIASES) {
    const deployment = AZURE_MODEL_DEPLOYMENTS[alias];
    if (!deployment) {
      // Catalog drift: an alias exists but has no deployment mapping.
      // Fail loudly rather than silently dropping the alias — the
      // install must be paired with a catalog correction first.
      throw new Error(
        `AI worker catalog alias '${alias}' has no AZURE_MODEL_DEPLOYMENTS mapping. ` +
          "Run the deployment-probe pattern from release 0.1.42 and update the catalog.",
      );
    }
    // Expose each deployed model under BOTH names its callers use: the
    // canonical alias (claude-azure speaks aliases over /v1/messages)
    // and the bare Azure deployment name (codex/copilot speak the
    // deployment name over /responses — it is their wire model). Both
    // map to the same azure/<deployment>. Without the deployment-named
    // entry LiteLLM rejects copilot's gpt-5.5 with 400/404 because it
    // only knew the alias.
    for (const modelName of [alias, deployment]) {
      if (seen.has(modelName)) continue;
      seen.add(modelName);
      entries.push({ modelName, azureDeployment: deployment });
    }
  }
  return entries;
}

/**
 * Serializes the LiteLLM config YAML. We hand-roll the YAML (rather
 * than depending on a runtime YAML library) for two reasons:
 *
 *   1. The output shape is fixed and trivial — model_list + litellm_settings
 *      + general_settings. A 50-line emitter is simpler than a dependency.
 *
 *   2. LiteLLM's config consumer is sensitive to the `os.environ/<name>`
 *      reference syntax for credentials. Emitting them as literal strings
 *      (not via a YAML library's string-quoting heuristics) keeps the
 *      output predictable across YAML library versions.
 *
 * The os.environ references match the env vars the docker-compose
 * service propagates to the container (AZURE_OPENAI_ENDPOINT,
 * AZURE_OPENAI_API_KEY, AZURE_OPENAI_API_VERSION, LITELLM_MASTER_KEY).
 */
export function renderLitellmConfigYaml(entries: readonly ModelListEntry[]): string {
  const lines: string[] = [];
  lines.push("# DERIVED FILE — do not hand-edit.");
  lines.push("# Generated from packages/platform-contracts/src/ai-worker-catalog.ts");
  lines.push("# by deploy/local-edition/support/generate-litellm-config.ts at install time.");
  lines.push("# Re-running install (or doctor --regenerate) rewrites this file from the");
  lines.push("# current catalog state. Single Source of Truth: the catalog wins.");
  lines.push("");
  lines.push("model_list:");
  for (const entry of entries) {
    lines.push(`  - model_name: ${entry.modelName}`);
    lines.push("    litellm_params:");
    lines.push(`      model: azure/${entry.azureDeployment}`);
    lines.push("      api_base: os.environ/AZURE_OPENAI_ENDPOINT");
    lines.push("      api_key: os.environ/AZURE_OPENAI_API_KEY");
    lines.push("      api_version: os.environ/AZURE_OPENAI_API_VERSION");
  }
  lines.push("");
  lines.push("litellm_settings:");
  lines.push("  drop_params: true");
  lines.push("  set_verbose: false");
  lines.push("");
  lines.push("general_settings:");
  lines.push("  master_key: os.environ/LITELLM_MASTER_KEY");
  lines.push("");
  return lines.join("\n");
}

/**
 * Generates the LiteLLM config and writes it to the bundle's generated
 * directory. Install scripts call this once at install time after
 * ensureAzureCliEnv has populated DATACORE_LITELLM_* env vars; the
 * generated file is then mounted read-only into the LiteLLM container
 * via docker-compose.yml.
 */
export function writeLitellmConfig(outputPath: string): void {
  const entries = litellmModelListFromCatalog();
  const yaml = renderLitellmConfigYaml(entries);
  writeFileSync(outputPath, yaml, "utf8");
}

/**
 * The container env vars the LiteLLM proxy consumes, each paired with the
 * canonical DATACORE_-prefixed source key it is projected from. This is the
 * single source of truth for "what env LiteLLM needs": renderLitellmConfigYaml
 * above references these TARGET names via `os.environ/<TARGET>`, and
 * writeLitellmEnv below materializes them into generated/litellm.env (mounted
 * into the container via docker-compose `env_file`). Adding an `os.environ/`
 * reference to the YAML MUST be paired with an entry here, and vice versa.
 *
 * `from` selects which canonical generated file supplies the value:
 *   - "azure": generated/azure-cli.env — the operator's Azure inputs, resolved
 *     once by ensureAzureCliEnv (the single operator-input source).
 *   - "bundle": the bundle .env — the LiteLLM proxy master key, a secret minted
 *     by ensureLocalEnv.
 * No value is duplicated into the bundle .env for compose interpolation; the
 * container reads this dedicated env file, the same pattern coordinator/gateway
 * /runtime already use.
 */
export const LITELLM_CONTAINER_ENV_CONTRACT = [
  { target: "AZURE_OPENAI_ENDPOINT", source: "DATACORE_AZURE_OPENAI_ENDPOINT", from: "azure" },
  { target: "AZURE_OPENAI_API_KEY", source: "DATACORE_AZURE_OPENAI_API_KEY", from: "azure" },
  { target: "AZURE_OPENAI_API_VERSION", source: "DATACORE_AZURE_OPENAI_API_VERSION", from: "azure" },
  { target: "LITELLM_MASTER_KEY", source: "DATACORE_LITELLM_MASTER_KEY", from: "bundle" },
] as const;

/**
 * Materialize generated/litellm.env from the canonical sources so the LiteLLM
 * container can read its credentials via docker-compose `env_file` instead of
 * `${...}` interpolation out of the bundle .env. Pure derived output: a full
 * rewrite of the four contract vars, translating each DATACORE_-prefixed source
 * key to the un-prefixed name LiteLLM's config expects (os.environ/<TARGET>).
 * MUST run after ensureAzureCliEnv (azure-cli.env) and ensureLocalEnv (bundle
 * .env). Fails loudly on any missing value, so a misconfigured install cannot
 * ship a LiteLLM container with empty credentials (api_base=None -> model
 * calls 500).
 */
export function writeLitellmEnv(litellmEnvPath: string, azureCliEnvPath: string, bundleEnvPath: string): void {
  const azure = readShellEnvFileOrEmpty(azureCliEnvPath);
  const bundle = readShellEnvFileOrEmpty(bundleEnvPath);
  const lines: string[] = [
    "# DERIVED FILE — do not hand-edit.",
    "# Generated by deploy/local-edition/support/generate-litellm-config.ts (writeLitellmEnv)",
    "# at install time, then mounted into the LiteLLM container via docker-compose env_file.",
    "# Single source of truth: DATACORE_-prefixed keys in generated/azure-cli.env",
    "# (operator Azure inputs) and the bundle .env (proxy master key).",
    "",
  ];
  for (const { target, source, from } of LITELLM_CONTAINER_ENV_CONTRACT) {
    const value = (from === "azure" ? azure : bundle)[source]?.trim();
    if (!value) {
      throw new Error(
        `writeLitellmEnv: ${source} is missing from ${from === "azure" ? azureCliEnvPath : bundleEnvPath}; ` +
          "ensureAzureCliEnv and ensureLocalEnv must populate it before the LiteLLM env file is generated.",
      );
    }
    lines.push(`${target}=${value}`);
  }
  writeFileSync(litellmEnvPath, `${lines.join("\n")}\n`, "utf8");
}

export async function main(): Promise<number> {
  const outputPath = process.argv[2];
  if (!outputPath) {
    console.error("Usage: bun generate-litellm-config.ts <output-path>");
    return 2;
  }
  writeLitellmConfig(outputPath);
  console.log(`Wrote LiteLLM config to ${outputPath}`);
  return 0;
}

if (import.meta.main) {
  process.exit(await main());
}
