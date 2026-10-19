import { loadPricingTableFromPath } from "./litellm-cost-middleware.ts";

/**
 * G3, pricing table preflight (docs/archive/operations/azure-workload-plan.md).
 *
 * `loadPricingTableFromPath` already fails loud on a missing or malformed
 * file and on an absent currency -- that's the middleware's own contract,
 * reused here rather than re-implemented. The one thing this preflight adds
 * is treating an *unset* DATACORE_PRICING_TABLE_PATH as a failure rather
 * than the middleware's own opt-out-by-default semantics: the middleware is
 * right to treat "no path" as "no cost annotation wanted", but this gate
 * exists specifically to confirm the operator *did* opt in, since G4/G5
 * (the Foundry model probe and spend band controller) are unenforceable
 * without a real cost figure behind them.
 */

const PRICING_TABLE_PATH_VAR = "DATACORE_PRICING_TABLE_PATH";

export interface PricingTablePreflightResult {
  readonly ok: boolean;
  readonly currency: string | null;
  readonly error: string | null;
}

export function checkPricingTablePreflight(env: NodeJS.ProcessEnv = process.env): PricingTablePreflightResult {
  const path = env[PRICING_TABLE_PATH_VAR];
  if (!path || !path.trim()) {
    return { ok: false, currency: null, error: `${PRICING_TABLE_PATH_VAR} is not set.` };
  }
  try {
    const table = loadPricingTableFromPath(path);
    if (!table) {
      // Unreachable given the non-empty check above -- loadPricingTableFromPath
      // only returns null for an unset/empty path -- but narrows the type
      // rather than asserting past it.
      return { ok: false, currency: null, error: `${PRICING_TABLE_PATH_VAR} is not set.` };
    }
    return { ok: true, currency: table.currency, error: null };
  } catch (error) {
    return { ok: false, currency: null, error: error instanceof Error ? error.message : String(error) };
  }
}

export function pricingTablePreflightMain(argv: readonly string[] = []): number {
  void argv;
  const result = checkPricingTablePreflight();
  if (!result.ok) {
    console.error(`Pricing table preflight failed: ${result.error}`);
    return 1;
  }
  console.log(`Pricing table preflight: ok (currency ${result.currency}).`);
  return 0;
}

export const main = pricingTablePreflightMain;
