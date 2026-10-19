/** Azure model names retained for the optional Local Edition proxy path. */
export const AZURE_MODEL_ALIASES = [
  "azure-gpt-5.6-sol",
  "azure-kimi-k2.6",
] as const;

// Native Claude Code CLI model aliases. These are the CLI's own `--model`
// aliases ("an alias for the latest model"), not Azure deployment names: this
// family is provider "direct" and never touches LiteLLM or the Azure foundry.
//
// "fable" is deliberately absent. The CLI accepts it, but Fable is credit-metered
// on the Anthropic side, so a dispatch that lands on it spends outside BOTH the
// Azure spend band (scripts/spend-band-controller.sh) and the pricing table that
// populates cost_cents. Omitting it here is the enforcement: registry identities
// and executor profiles are generated from this list, so an unlisted model has no
// identity to dispatch to.
//
// The corollary is that claudeCodeWorkerCommand must ALWAYS pass --model
// explicitly. Without the flag the CLI inherits the host operator's default
// model, which is a setting Datacore does not control and which can be Fable.
export const CLAUDE_CODE_MODEL_ALIASES = ["opus", "sonnet", "haiku"] as const;

// Native Codex CLI model slugs, passed directly to `codex -m`.
export const CODEX_CLI_MODEL_ALIASES = [
  "gpt-6.1-sol",
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6-luna",
] as const;

// Official Antigravity CLI profiles selected in the hosted worker registry.
export const AGY_CLI_MODEL_ALIASES = [
  "gemini-3.8-flash-high",
  "gemini-3.7-flash-high",
  "gemini-3.6-flash-high",
  "gemini-3.1-pro-high",
  "claude-sonnet-4-6",
  "claude-opus-4-6-thinking",
  "gpt-oss-120b-medium",
] as const;

export type AzureModelAlias = (typeof AZURE_MODEL_ALIASES)[number];
export const AZURE_MODEL_DEPLOYMENTS = {
  "azure-gpt-5.6-sol": "gpt-5.6-sol",
  "azure-kimi-k2.6": "Kimi-K2.6",
} as const satisfies Record<AzureModelAlias, string>;

/**
 * Azure-side reasoning capability per model alias.
 *
 * Empirically determined against the deployed primary Azure endpoint
 * (example-existing-resources-instance) on 2026-08-11, re-probed after the account's
 * deployments changed. gpt-5.6-sol rejects the `reasoning` request field
 * with the same 400 "Unknown parameter: 'reasoning'" the old gpt-5.4
 * family gave (see release 0.1.54, RELEASES/0.1.54.md, for that
 * precedent). Kimi-K2.6 accepts it and returns 200 with a populated
 * `reasoning_content` field in the response.
 *
 * The litellm-cost-middleware T3 lever (reasoning.effort default
 * injection) consults this set so requests against non-reasoning
 * models are never rewritten with a field Azure will reject.
 *
 * Adding a new Azure alias: probe it empirically with a minimal
 * request containing `reasoning: {effort: "low"}`. If Azure returns
 * 200, add it here. If Azure returns the "Unknown parameter"
 * 400 above, omit it.
 */
export const AZURE_REASONING_CAPABLE: ReadonlySet<AzureModelAlias> = new Set([
  "azure-kimi-k2.6",
] as const);

export function supportsReasoning(alias: string): alias is AzureModelAlias {
  return isAzureModelAlias(alias) && AZURE_REASONING_CAPABLE.has(alias);
}

export function isAzureModelAlias(model: string): model is AzureModelAlias {
  return AZURE_MODEL_ALIASES.includes(model as AzureModelAlias);
}

export function canonicalAzureModelAlias(model: string): AzureModelAlias | string {
  if (isAzureModelAlias(model)) return model;
  const alias = AZURE_MODEL_ALIASES.find((candidate) => AZURE_MODEL_DEPLOYMENTS[candidate] === model);
  return alias ?? model;
}
