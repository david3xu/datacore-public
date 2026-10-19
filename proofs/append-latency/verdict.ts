import type { LatencyVerdict, ProofOptions } from "./types";

/**
 * "Fails only when a threshold is configured" (docs/archive/architecture/azure-hybrid-deployment-plan.md
 * Phase 1). passUnderMs/noGoAtMs null means the operator explicitly left the
 * gate informational -- no verdict, no exit-code consequence.
 */
export function classifyLatencyVerdict(
  p95Ms: number,
  thresholds: Pick<ProofOptions, "passUnderMs" | "noGoAtMs">,
): LatencyVerdict {
  if (thresholds.passUnderMs === null || thresholds.noGoAtMs === null) {
    return "no-threshold-configured";
  }
  if (p95Ms < thresholds.passUnderMs) return "pass";
  if (p95Ms >= thresholds.noGoAtMs) return "no-go";
  return "warn";
}
