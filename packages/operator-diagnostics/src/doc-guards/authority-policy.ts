export const keyDocs = [
  "README.md",
  "docs/documentation-map.md",
  "docs/platform-usage-flow.md",
  "docs/operations/install-to-usage-guide.md",
  "docs/architecture/component-interaction-model.md",
  "docs/architecture/use-case-lifecycle-operations-flow.md",
  "docs/architecture/human-to-ai-team-execution-flow.md",
  "docs/ai-client-support-matrix.md",
  "docs/operations/product-health-and-release-readiness.md",
];

export const activeAuthorityDocs = [
  "README.md",
  "plan.md",
  "docs/decisions/0008-per-agent-identity-and-platform-auth.md",
  "docs/decisions/0009-platform-audit-event-vocabulary.md",
  "docs/decisions/0010-platform-deploy-topology-and-component-discovery.md",
  "docs/decisions/0011-independent-component-versioning-and-platform-compatibility-matrix.md",
  "docs/decisions/0012-task-lease-claim-contract.md",
  "infra/README.md",
  "docs/product/front-door-surface-implementation-plan.md",
  "services/coordinator/docs/decisions/0001-coordinator-mvp-scope.md",
  "services/coordinator/README.md",
  "services/coordinator/plan.md",
  "services/coordinator/docs/decisions/README.md",
  "services/coordinator/docs/operations/quickstart.md",
  "services/coordinator/docs/operations/ai-team-worker-bundle.md",
  "services/gateway/README.md",
  "services/gateway/plan.md",
  "services/gateway/docs/decisions/README.md",
  "services/runtime/plan.md",
];

export const docsRequiringLastUpdated = new Set([
  "docs/documentation-map.md",
  "docs/platform-usage-flow.md",
  "docs/operations/ai-team-role-allocation.md",
  "docs/operations/install-to-usage-guide.md",
  "docs/operations/ai-worker-evidence-contract.md",
  "docs/operations/review-rework-close-protocol.md",
  "docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md",
  "docs/architecture/component-interaction-model.md",
  "docs/architecture/use-case-lifecycle-operations-flow.md",
  "docs/architecture/human-to-ai-team-execution-flow.md",
  "docs/ai-client-support-matrix.md",
  "docs/operations/local-edition-user-guide.md",
  "docs/operations/product-health-and-release-readiness.md",
]);

export const requiredPatterns: Record<string, readonly RegExp[]> = {
  "docs/architecture/component-interaction-model.md": [/Runtime is the system of record/s, /Coordinator is the service that wakes or resumes workers/s],
  "docs/architecture/use-case-lifecycle-operations-flow.md": [/Coordinator is the workflow plane/s, /Gateway is the governance\/control plane/s],
  "docs/architecture/human-to-ai-team-execution-flow.md": [/Runtime is the system of record/s, /Coordinator is the workflow plane/s, /host worker bridge/s],
  "docs/platform-usage-flow.md": [/Coordinator wakes and routes workers behind Runtime/s],
  "docs/ai-client-support-matrix.md": [/front doors.*human-facing AI tools/s, /workers.*execution roles.*Coordinator wakes behind the/s],
};

export const forbiddenPhrases: Record<string, string> = {
  "gateway is the front door": "Gateway must not be described as the front door.",
  "gateway is a supported ai-client front door": "Gateway must stay a behind-the-scenes governance plane.",
  "coordinator is the system of record": "Coordinator must not replace Runtime as the system of record.",
  "runtime is the workflow plane": "Runtime must not be described as the workflow plane.",
  "workers are human-facing": "Workers must not be described as human-facing.",
};

export const forbiddenSplitRepoRefs = ["datacore-runtime", "datacore-coordinator", "datacore-gateway"];
export const retiredSharedContractPath = "services/shared/contracts";
export const linkPattern = /\[[^\]]+\]\(([^)]+)\)/g;
export const lastUpdatedPattern = /^Last updated: \d{4}-\d{2}-\d{2}$/m;

export const supersededOpsDocs = [
  "ai-team-role-gap-analysis.md",
  "azure-cli-lifecycle-playbook.md",
  "azure-workload-plan.md",
  "hardcoded-issues-audit.md",
  "dcp-ready1-live-client-reaudit.md",
  "dcp-ready1-live-fallback-snapshot.md",
  "dcp-ready1-parallel-observation.md",
  "dcp-ready1-product-doctor-supportability.md",
  "dcp-ready1-product-health-bar.md",
  "dcp-ready1-safe-disablement.md",
  "front-door-proof.md",
  "github-monorepo-cutover-workflow.md",
  "live-datacore-cutover-readiness.md",
  "live-datacore-cutover-runbook.md",
  "live-datacore-final-cutover-checklist.md",
  "live-datacore-replacement-bar.md",
  "monorepo-migration.md",
  "one-repo-closure-inventory.md",
  "planning-ledger-lifecycle-proof.md",
];
export const supersededProductDocs = [
  "azure-cli-worker-bootstrap.md",
  "completion-roadmap.md",
  "front-door-lifecycle-control-plan.md",
  "lifecycle-structure-refactor-plan.md",
  "memory-compression-and-context-plan.md",
  "p0-12-design-2026-06-09.md",
  "software-lifecycle-closure-plan.md",
  "worker-discovery-surface.md",
  "front-door-surface-implementation-plan.md",
  "local-edition-packaging-plan.md",
  "phase-4-implementable-spec.md",
  "phase-4-test-coverage-followup.md",
  "product-readiness-roadmap-2026-06-09.md",
  "real-product-readiness-and-live-disable-plan.md",
];
export const historicalOpsDocs = ["local-edition-laptop-install.md", "runtime-import-runbook.md", "shared-contract-relocation-runbook.md", "upgrade-story.md"];
export const historicalArchitectureDocs = [
  "azure-hybrid-deployment-plan.md",
  "user-readiness-diagnosis-deep.md",
  "shared-contract-relocation-inventory.md",
  "directory-structure-action-plan.md",
  "directory-structure-refactor-plan.md",
  "repo-directory-structure-target.md",
  "monorepo-directory-target.md",
  "whole-codebase-implementation-plan.md",
  "workflow-productization-mini-plan.md",
  "workflow-productization-task-breakdown.md",
  "workflow-productization-stream-closure-summary.md",
];

export const allowedRootProductDocs = new Set([
  "headroom-project-research-instructions.md",
  "phase-4.5-cache-hints-guide.md",
  "phase-5-plus-strategy.md",
  "phase-5-lazy-memory-guide.md",
  "phase-8-handoff-scratchpad.md",
  "idea-to-product-lifecycle-target.md",
  "todos-roadmap-and-gap-analysis-2026-06-11.md",
]);

export const allowedRootOperationsDocs = new Set([
  "ai-software-lifecycle-platform.md",
  "ai-team-role-allocation.md",
  "ai-team-role-profile-book.md",
  "ai-team-role-runbooks.md",
  "forced-code-doc-discipline.md",
  "front-door-claude-desktop-handbook.md",
  "front-door-mcp-tool-surface.md",
  "front-door-supported-workflow-bundle.md",
  "claude-desktop-auto-workflow.md",
  "claude-desktop-planning-ledger-protocol.md",
  "ai-worker-evidence-contract.md",
  "worker-graph-emission-contract.md",
  "review-rework-close-protocol.md",
  "install-to-usage-guide.md",
  "local-edition-quickstart.md",
  "local-edition-key-rotation.md",
  "postgres-recovery-runbook.md",
  "local-edition-user-guide.md",
  "product-health-and-release-readiness.md",
  "role-scoped-tool-bundles.md",
  "micro1-project-runbook.md",
  "agent-trace-export.md",
  "ai-team-workflow-traps.md",
]);
