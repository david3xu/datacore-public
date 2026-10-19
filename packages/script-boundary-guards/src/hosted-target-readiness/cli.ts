import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

import { checkHostedTargetReadiness } from "./index.ts";
import { HOSTED_CAPABILITY_DEBT, HOSTED_CAPABLE_PROOFS } from "./policy.ts";
import { rootDir } from "../shared/paths.ts";

const UNCLASSIFIED_HINT =
  "classify it in HOSTED_CAPABLE_PROOFS or LOCAL_ONLY_PROOFS; local-only is the safe default";
const BINDING_HINT =
  "a hosted-capable proof must resolve its target from configuration; importing the canonical local host still pins it locally";
const UNDECLARED_HINT =
  "the plan reuses this proof for a hosted phase; make it hosted-capable or record a debt entry naming the blocking site";
const STALE_HINT = "this proof is now hosted-capable; remove the debt entry so the list shrinks";

/**
 * G2 hosted-target readiness entry point (ADR 0025 Phase 0).
 *
 * Refuses to let a reused local proof be treated as a hosted gate before it can
 * honestly address a hosted target.
 */
export function hostedTargetReadinessMain(argv: readonly string[] = []): number {
  const result = checkHostedTargetReadiness(rootDir, LOCAL_LOOPBACK_HOST);

  if (argv.includes("--report")) {
    console.log("Hosted-target readiness report");
    console.log(`Hosted-capable proofs: ${HOSTED_CAPABLE_PROOFS.length}`);
    for (const proof of HOSTED_CAPABLE_PROOFS) {
      console.log(` + ${proof}`);
    }
    console.log(`Outstanding hosted-capability debt: ${HOSTED_CAPABILITY_DEBT.length}`);
    for (const entry of HOSTED_CAPABILITY_DEBT) {
      console.log(` - ${entry.proof} at ${entry.blockingSite}`);
      console.log(`   ${entry.reason}`);
    }
    return 0;
  }

  const failed =
    result.unclassified.length > 0 ||
    result.localBindings.length > 0 ||
    result.undeclaredDebt.length > 0 ||
    result.staleDebt.length > 0;

  if (failed) {
    console.error("Hosted-target readiness drift detected.");
    for (const proof of result.unclassified) {
      console.error(` - proofs/${proof}: unclassified; ${UNCLASSIFIED_HINT}`);
    }
    for (const path of result.localBindings) {
      console.error(` - ${path}: local binding inside a hosted-capable proof; ${BINDING_HINT}`);
    }
    for (const proof of result.undeclaredDebt) {
      console.error(` - proofs/${proof}: reused as a hosted gate but not hosted-capable; ${UNDECLARED_HINT}`);
    }
    for (const proof of result.staleDebt) {
      console.error(` - proofs/${proof}: stale debt entry; ${STALE_HINT}`);
    }
    return 1;
  }

  console.log(
    `Hosted-target readiness: ok (${HOSTED_CAPABLE_PROOFS.length} hosted-capable proofs, ${HOSTED_CAPABILITY_DEBT.length} recorded debt entries, no unclassified proofs and no local bindings).`,
  );
  return 0;
}

export const main = hostedTargetReadinessMain;
