# Pricing table

Last updated: 2026-09-26

> The rates and deployment observations below are an Azure snapshot dated
> 2026-08-11 for the optional Local Edition cost middleware. They do not
> describe billing for official Codex CLI workers, which use native provider
> logins and bypass this middleware. Verify rates and deployments before using
> this table for current cost reporting.

This directory ships `pricing-per-model.example.json` with public Azure
OpenAI rates as of the date in its `version` field. The cost middleware
loads it at startup when `DATACORE_PRICING_TABLE_PATH` points at it (or
at a copy the operator has edited).

## Why this exists

The cost middleware (T4 from the 0.1.52→0.1.59 arc) annotates every
JSONL record with `cost_cents` computed from this table. Before P0-6
(2026-06-09 product-readiness audit) the table shipped with synthetic
numbers (`version: synthetic-for-live-verify-2026-06-08`) — the
cost_cents field existed but the values were meaningless.

## Schema

The pricing table is a JSON object:

```json
{
  "version": "<string — operator-meaningful identifier>",
  "currency": "<string — e.g. USD>",
  "models": {
    "<alias>": {
      "input_per_million": <number, USD per 1M input tokens>,
      "cached_input_per_million": <number, USD per 1M cached input tokens>,
      "output_per_million": <number, USD per 1M output tokens>
    }
  }
}
```

The middleware's `parsePricingTable` validates strictly — any structural
defect (missing field, wrong type, negative number) throws at startup.
Silent-wrong is the worst failure mode for cost telemetry; the loader
prefers failing loud.

## Currently-tracked aliases

Match `AZURE_MODEL_ALIASES` in `packages/platform-contracts/src/ai-worker-catalog.ts`:

| Alias | Source | Verified |
|---|---|---|
| `azure-gpt-5.6-sol` | Azure OpenAI Standard Global, ShortContext tier | 2026-08-11 |
| `azure-kimi-k2.6` | Azure Fireworks Models, Data Zone tier (eastus, the region the Foundry account actually runs in) | 2026-08-11 |

**2026-08-11: the account's deployments changed underneath this table.**
The prior six-entry GPT-5.4 family (gpt-5.5, gpt-5.4, gpt-5.4-mini,
gpt-5.4-nano, gpt-5.1-codex, gpt-5.1-codex-mini) is gone from
`example-existing-resources-instance` entirely — confirmed via
`az cognitiveservices account deployment list` and live completion
calls returning 404 `DeploymentNotFound` for every one of those
deployment names. The account now runs exactly two deployments:
`gpt-5.6-sol` (created 2026-07-29) and `Kimi-K2.6` (recreated
2026-08-05), both created directly against the account rather than
through this codebase. `ai-worker-catalog.ts` and this table are
updated to match; see that file's own comments for the full story.

This is also the second real instance (after `azure-kimi-k2.6` briefly
having no entry at all) of the exact failure mode G3 — the pricing
table preflight, `packages/observability/src/pricing-table-preflight.ts`
— exists partway to catch: G3 confirms the table exists and parses, but
cannot catch either missing per-model coverage or a model that's been
un-deployed. Both are a different, larger gate ("does table coverage
match the live catalog") that does not exist yet.

## Sources (2026-08-11 snapshot)

Verified directly against the Azure Retail Prices API and the live
deployment list, not third-party aggregators:

```
az cognitiveservices account deployment list --name example-existing-resources-instance --resource-group example-existing-resources

curl -sG https://prices.azure.com/api/retail/prices \
  --data-urlencode "\$filter=armRegionName eq '<region>' and contains(productName,'OpenAI')"
```

- GPT-5.6-sol (ShortContext tier — the LongContext tier roughly doubles all three rates): $5.00/$30.00 per 1M input/output, cached input $0.50 — meter `5.6 sol ShortCo Inp Std Gl` / `5.6 sol ShortCo Opt Std Gl` / `5.6 sol ShortCo Cd Inp Std Gl`
- Kimi-K2.6: $1.045/$4.40 per 1M, cached $0.176 — product "Azure Fireworks Models", meter `FW Kimi K2.6 Inp DZ Tokens` / `FW Kimi K2.6 Outp DZ Tokens` / `FW Kimi K2.6 Cache Inp DZ Tokens`, **region-specific and not available in every region** (confirmed zero listings for `australiaeast`; confirmed present for `eastus`, which is where `example-existing-resources-instance` actually runs)

"Global" (`Gl`) deployment-tier GPT pricing is region-invariant by
design — the same rate applies in `australiaeast` and `eastus`,
confirmed by querying both. Kimi's Data Zone pricing is not; it varies
by region and the table above reflects the account's actual region.

Cached-input rate follows the "10% of standard" pattern Azure/OpenAI
established with GPT-5 family launch pricing for the GPT models. Kimi's
cached rate (~16.8% of standard) is Fireworks' own published rate, used
directly rather than assumed to follow the same ratio.

## Update procedure

Pricing changes. When it does:

1. Look up the current rate on
   <https://azure.microsoft.com/en-us/pricing/details/azure-openai/>
   for each model in `AZURE_MODEL_ALIASES`.
2. Update the entries here. Use `cached_input_per_million` from the
   model's specific cached-input rate if Azure publishes it; otherwise
   apply the 10% default consistent with GPT-5 family pricing.
3. Update the `version` field to a meaningful identifier
   (e.g. `azure-openai-public-rates-YYYY-MM-DD`).
4. Commit. Note the source URLs in the commit message.
5. For an active install, also update the operator-edited file
   (typically `<install-dir>/pricing-per-model.json`) and restart the
   cost middleware so it reloads.

## Per-record audit trail

Every JSONL record the middleware writes carries
`pricing_table_version` — the value at the time the cost was
computed. If you change rates, old records keep their original
attribution so historical costs remain reproducible.

## Why we don't ship a price fetcher

A scraper that pulls rates from Azure's pricing page automatically
sounds nice but has two problems:

1. Azure's pricing page is a marketing surface, not a stable
   contract. The HTML/structure changes; the scraper breaks
   silently and quietly starts shipping stale prices.
2. Pricing has real consequences (operators making capacity
   decisions, budget alerts). A human review per update is the
   honest path — we want the operator to *see* "Azure raised
   gpt-5.4-mini output by 15%" before that lands in production
   cost telemetry.

The manual procedure above takes ten minutes per quarter. Worth it.
