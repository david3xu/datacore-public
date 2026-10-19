#!/usr/bin/env bun
export { parseOptions } from "./args";
export { assertClosedLedger, assertTeamStateReady, eventId, nestedEventId } from "./assertions";
export { dispatchCommand } from "./command-dispatch";
export type { CommandHandler } from "./command-dispatch";
export { main } from "./main";
export {
  AUTO_WORKFLOW_REQUIRED_MCP_TOOLS,
  PREFLIGHT_FAILURE_PREFIX,
  runPreflight,
} from "./preflight";
export type {
  PreflightDependencies,
  RunPreflightOptions,
} from "./preflight";
export { handleRunCommand } from "./run-command";
export { runAutoWorkflowProof } from "./run-proof";
export type {
  ClosedLedgerExpectation,
  McpSurfaceCheckMetrics,
  PreflightResult,
  ProofOptions,
} from "./types";

import { main } from "./main";

if (import.meta.main) {
  process.exit(await main());
}
