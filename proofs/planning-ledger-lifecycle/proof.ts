#!/usr/bin/env bun
export { parseSummaryArgs } from "./args";
export {
  createPlanningLedgerLifecycleRunOptions,
  main,
  runPlanningLedgerLifecycleProof,
  writePlanningLedgerLifecycleSummary,
} from "./main";
export { createPlanningLedgerLifecycleProofSummary } from "./summary";

import { main } from "./main";

if (import.meta.main) {
  process.exit(main());
}
