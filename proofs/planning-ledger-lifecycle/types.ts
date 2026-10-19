export interface SummaryOptions {
  readonly summaryPath: string;
}

export interface PlanningLedgerLifecycleProofSummary {
  readonly status: "ok";
  readonly proof: "planning-ledger-lifecycle";
  readonly verified_steps: readonly string[];
  readonly evidence: {
    readonly architecture_doc: string;
    readonly plan: string;
    readonly projection_service: string;
    readonly projection_tests: string;
    readonly lifecycle_tests: string;
    readonly mcp_contract: string;
    readonly openapi_contract: string;
  };
  readonly non_authority_guarantees: readonly string[];
}
