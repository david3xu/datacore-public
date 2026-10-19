import type { PlanningLedgerLifecycleProofSummary } from "./types";

export function createPlanningLedgerLifecycleProofSummary(): PlanningLedgerLifecycleProofSummary {
  return {
    status: "ok",
    proof: "planning-ledger-lifecycle",
    verified_steps: [
      "idea captured as Runtime-owned planning ledger events",
      "ledger projection replays create/revise/link/close events into current state",
      "ledger links categorize tasks, decisions, evidence, reviews, rework, lessons, and sessions",
      "ledger-linked tasks remain routed through existing task lifecycle surfaces",
      "ledger-only decision links cannot satisfy implementation decision-readiness",
      "ledger-only evidence and lesson links cannot satisfy close gates",
      "Runtime MCP and HTTP surfaces expose ledger read/write contracts without changing Coordinator routing",
    ],
    evidence: {
      architecture_doc: "docs/archive/architecture/runtime-owned-planning-ledger.md",
      plan: "plan.md#DCP-LEDGER1",
      projection_service: "services/runtime/src/features/planning-ledgers/service.ts",
      projection_tests: "services/runtime/tests/platform/planning-ledger-projection.test.ts",
      lifecycle_tests: "services/runtime/tests/platform/tasks-lifecycle.test.ts",
      mcp_contract: "services/runtime/contracts/mcp/get_planning_ledgers.json",
      openapi_contract: "services/runtime/contracts/http/openapi.yaml",
    },
    non_authority_guarantees: [
      "ledger state does not replace task lifecycle status",
      "ledger links do not satisfy required_evidence",
      "ledger links do not create review verdicts",
      "ledger links do not create lesson events",
      "ledger links do not claim, lease, dispatch, or route work",
    ],
  };
}
