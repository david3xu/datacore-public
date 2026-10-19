export const CHECK_DOCS_SCRIPT_PATH = "scripts/check-docs.sh";
export const DOCS_AUDIT_SCRIPT_PATH = "scripts/docs-audit.sh";
export const CHECK_DOC_COMMANDS_SCRIPT_PATH = "scripts/check-doc-commands.sh";
export const CHECK_ENDPOINT_LITERALS_SCRIPT_PATH = "scripts/check-endpoint-literals.sh";
export const CHECK_HOSTED_TARGET_READINESS_SCRIPT_PATH = "scripts/check-hosted-target-readiness.sh";
export const CHECK_LANGUAGE_POLICY_SCRIPT_PATH = "scripts/check-language-policy.sh";
export const CHECK_LOCAL_EDITION_ARTIFACT_LANGUAGE_SCRIPT_PATH = "scripts/check-local-edition-artifact-language.sh";
export const CHECK_PACKAGE_BOUNDARIES_SCRIPT_PATH = "scripts/check-package-boundaries.sh";
export const CHECK_PRICING_TABLE_PREFLIGHT_SCRIPT_PATH = "scripts/check-pricing-table-preflight.sh";
export const SPEND_BAND_CONTROLLER_SCRIPT_PATH = "scripts/spend-band-controller.sh";
export const CHECK_SCRIPT_BOUNDARIES_SCRIPT_PATH = "scripts/check-script-boundaries.sh";
export const COORDINATOR_CUTOVER_REPORT_SCRIPT_PATH = "scripts/coordinator-cutover-report.sh";
export const CUTOVER_AUDIT_BUNDLE_SCRIPT_PATH = "scripts/cutover-audit-bundle.sh";
export const LOG_LEGACY_FALLBACK_SCRIPT_PATH = "scripts/log-legacy-fallback.sh";
export const PLATFORM_LIVE_INVENTORY_SCRIPT_PATH = "scripts/platform-live-inventory.sh";
export const PRODUCT_DOCTOR_SCRIPT_PATH = "scripts/product-doctor.sh";
export const PRODUCT_HEALTH_SCRIPT_PATH = "scripts/product-health.sh";
export const PROVE_APPEND_LATENCY_SCRIPT_PATH = "scripts/prove-append-latency.sh";
export const PROVE_HUMAN_AI_TEAM_FLOW_SCRIPT_PATH = "scripts/prove-human-ai-team-flow.sh";
export const PROVE_LIVE_DATABASE_READ_SURFACE_SCRIPT_PATH = "scripts/prove-live-database-read-surface.sh";
export const PROVE_LOCAL_EDITION_BUNDLE_SCRIPT_PATH = "scripts/prove-local-edition-bundle.sh";
export const PROVE_MEMORY_COMPRESSION_SCRIPT_PATH = "scripts/prove-memory-compression.sh";
export const PROVE_PLANNING_LEDGER_LIFECYCLE_SCRIPT_PATH = "scripts/prove-planning-ledger-lifecycle.sh";
export const VERIFY_LOCAL_EDITION_BUNDLE_SCRIPT_PATH = "scripts/verify-local-edition-bundle.sh";

export const CHECK_DOCS_DISPLAY_COMMAND = `bash ${CHECK_DOCS_SCRIPT_PATH}`;
export const PLATFORM_LIVE_INVENTORY_DISPLAY_COMMAND = `bash ${PLATFORM_LIVE_INVENTORY_SCRIPT_PATH}`;
export const PRODUCT_DOCTOR_DISPLAY_COMMAND = `bash ${PRODUCT_DOCTOR_SCRIPT_PATH}`;
export const PRODUCT_HEALTH_DISPLAY_COMMAND = `bash ${PRODUCT_HEALTH_SCRIPT_PATH}`;
export const LOG_LEGACY_FALLBACK_DISPLAY_COMMAND = `bash ${LOG_LEGACY_FALLBACK_SCRIPT_PATH}`;

export function bashCommand(scriptPath: string, args: readonly string[] = []): string {
  return ["bash", scriptPath, ...args].join(" ");
}

export function bashScriptCommand(scriptPath: string, args: readonly string[] = []): string[] {
  return ["bash", scriptPath, ...args];
}

export function bashSyntaxCheckCommand(...paths: readonly string[]): string {
  return ["bash", "-n", ...paths].join(" ");
}
