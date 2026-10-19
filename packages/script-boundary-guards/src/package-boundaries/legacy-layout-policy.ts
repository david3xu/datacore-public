export const operatorDiagnosticsProbeSourceRoot = "packages/operator-diagnostics/src";
export const operatorDiagnosticsProbeOwnerPath = "packages/operator-diagnostics/src/http/probes.ts";
export const retiredOperatorDiagnosticsLocalEntryPath = "packages/operator-diagnostics/src/basic-local-entry";
export const retiredOperatorDiagnosticsClaudeDesktopConfigPath = "packages/operator-diagnostics/src/claude-desktop-config";
export const retiredOperatorDiagnosticsReady1Path = "packages/operator-diagnostics/src/ready1";
export const retiredOperatorDiagnosticsCoordinatorCutoverPath = "packages/operator-diagnostics/src/coordinator-cutover";
export const retiredOperatorDiagnosticsBootstrapPlatformPath = "packages/operator-diagnostics/src/bootstrap-platform";

export const retiredOperatorDiagnosticsWorkspaceToolingPaths = [
  "packages/operator-diagnostics/workspace-install.ts",
  "packages/operator-diagnostics/workspace-package-tests.ts",
  "packages/operator-diagnostics/src/workspace-install",
  "packages/operator-diagnostics/src/workspace-package-tests",
  "packages/operator-diagnostics/tests/workspace-install",
  "packages/operator-diagnostics/tests/workspace-package-tests",
] as const;

export const retiredOperatorDiagnosticsWorkerRuntimePaths = [
  "packages/operator-diagnostics/src/workers",
  "packages/operator-diagnostics/tests/workers",
] as const;

export const retiredOperatorDiagnosticsProductHealthFiles = [
  "packages/operator-diagnostics/src/product-health.ts",
  "packages/operator-diagnostics/src/product-health-events.ts",
  "packages/operator-diagnostics/src/product-health-support-bundle.ts",
  "packages/operator-diagnostics/src/product-health-task-drafts.ts",
  "packages/operator-diagnostics/src/product-health-guards.ts",
  "packages/operator-diagnostics/src/product-health-guards-main.ts",
  "packages/operator-diagnostics/src/product-health-generated-state-guard.ts",
  "packages/operator-diagnostics/src/product-health-local-path-guard.ts",
  "packages/operator-diagnostics/src/product-health-path-scan.ts",
  "packages/operator-diagnostics/src/product-health-symlink-guard.ts",
  "packages/operator-diagnostics/src/product-health-types.ts",
] as const;

export const retiredOperatorDiagnosticsProductHealthTestFiles = [
  "packages/operator-diagnostics/tests/product-health.test.ts",
  "packages/operator-diagnostics/tests/product-health-events.test.ts",
  "packages/operator-diagnostics/tests/product-health-events-jsonl.test.ts",
  "packages/operator-diagnostics/tests/product-health-support-bundle.test.ts",
  "packages/operator-diagnostics/tests/product-health-task-drafts.test.ts",
  "packages/operator-diagnostics/tests/product-health-guards.test.ts",
] as const;

export const retiredOperatorDiagnosticsProductDoctorPaths = [
  "packages/operator-diagnostics/src/product-doctor.ts",
  "packages/operator-diagnostics/tests/product-doctor-doctor.test.ts",
  "packages/operator-diagnostics/tests/product-doctor-index.test.ts",
  "packages/operator-diagnostics/tests/product-doctor-support-bundle.test.ts",
] as const;

export const retiredOperatorDiagnosticsShimFiles = [
  "packages/operator-diagnostics/src/doc-guards.ts",
  "packages/operator-diagnostics/src/platform-live-inventory.ts",
] as const;

export const retiredScriptBoundaryGuardInternalFiles = [
  "packages/script-boundary-guards/src/data.ts",
  "packages/script-boundary-guards/src/files.ts",
  "packages/script-boundary-guards/src/inventory.ts",
  "packages/script-boundary-guards/src/main.ts",
  "packages/script-boundary-guards/src/outputs.ts",
  "packages/script-boundary-guards/src/package-boundaries.ts",
  "packages/script-boundary-guards/src/paths.ts",
  "packages/script-boundary-guards/src/render.ts",
  "packages/script-boundary-guards/src/script-surface.ts",
  "packages/script-boundary-guards/src/types.ts",
] as const;

export const retiredMemoryToolsInternalFiles = [
  "packages/memory-tools/src/capture-memory-observation.ts",
  "packages/memory-tools/src/capture-safety.ts",
  "packages/memory-tools/src/common.ts",
  "packages/memory-tools/src/compress-memory-observations.ts",
  "packages/memory-tools/src/events.ts",
  "packages/memory-tools/src/memory-compression-worker.ts",
  "packages/memory-tools/src/memory-compression-worker-briefing.ts",
  "packages/memory-tools/src/memory-compression-worker-context.ts",
  "packages/memory-tools/src/memory-compression-worker-main.ts",
  "packages/memory-tools/src/memory-compression-worker-task.ts",
  "packages/memory-tools/src/runtime-client.ts",
] as const;

export const operatorDiagnosticsPackageSelfImportPattern =
  /\bfrom\s+["']@datacore\/operator-diagnostics(?:\/[^"']*)?["']/u;
