import { lifecycleOwnershipCandidates } from "./checks";
import { checkPackageBoundaries } from "./runner";

function printLifecycleReport(): void {
  const candidates = lifecycleOwnershipCandidates();
  console.log("Lifecycle ownership candidate report");
  console.log("Authority roots: services/runtime, packages/lifecycle-vocabulary, packages/runtime-contracts, packages/runtime-client");
  if (candidates.length === 0) {
    console.log("No lifecycle ownership candidates found outside authority roots.");
    return;
  }

  for (const candidate of candidates) {
    console.log(` - ${candidate.path}: ${candidate.tokens.join(", ")}`);
  }
}

export function main(argv: readonly string[] = []): number {
  if (argv.includes("--lifecycle-report")) {
    printLifecycleReport();
    return 0;
  }

  const findings = checkPackageBoundaries();
  if (findings.length > 0) {
    console.error("Package boundary drift detected.");
    for (const finding of findings) {
      console.error(` - ${finding.path}: ${finding.message}`);
    }
    return 1;
  }
  console.log("Package boundary guard: ok (operator diagnostics, operator probes/product-health/product-doctor/doc-guards/live-inventory/local-entry/client-config/client-cutover/workflow-cutover/local-environment, memory tools/memory internals, script-boundary internals, shared source, Runtime client, lifecycle vocabulary, service storage, deploy topology, root tests, and working-note authority boundaries remain package-backed).");
  return 0;
}
