import { existsSync } from "node:fs";
import { join } from "node:path";
import { rootDir } from "../shared/paths";
import { read, walkSourceFiles } from "./check-support";
import {
  operatorDiagnosticsPackageSelfImportPattern,
  operatorDiagnosticsProbeOwnerPath,
  operatorDiagnosticsProbeSourceRoot,
  retiredOperatorDiagnosticsBootstrapPlatformPath,
  retiredOperatorDiagnosticsClaudeDesktopConfigPath,
  retiredOperatorDiagnosticsCoordinatorCutoverPath,
  retiredOperatorDiagnosticsLocalEntryPath,
  retiredOperatorDiagnosticsProductDoctorPaths,
  retiredOperatorDiagnosticsProductHealthFiles,
  retiredOperatorDiagnosticsProductHealthTestFiles,
  retiredOperatorDiagnosticsReady1Path,
  retiredOperatorDiagnosticsShimFiles,
  retiredOperatorDiagnosticsWorkerRuntimePaths,
  retiredOperatorDiagnosticsWorkspaceToolingPaths,
} from "./legacy-layout-policy";
import type { Finding } from "./types";

export function checkOperatorDiagnosticsProbeBoundaries(): Finding[] {
  const findings: Finding[] = [];

  if (existsSync(join(rootDir, retiredOperatorDiagnosticsLocalEntryPath))) {
    findings.push({
      path: retiredOperatorDiagnosticsLocalEntryPath,
      message: "local entry implementation must live under packages/operator-diagnostics/src/local-entry; keep basic-local-entry as a public export/wrapper name only",
    });
  }

  if (existsSync(join(rootDir, retiredOperatorDiagnosticsClaudeDesktopConfigPath))) {
    findings.push({
      path: retiredOperatorDiagnosticsClaudeDesktopConfigPath,
      message: "Claude Desktop config implementation must live under packages/operator-diagnostics/src/client-config/claude-desktop; keep claude-desktop-config as a public export/wrapper name only",
    });
  }

  if (existsSync(join(rootDir, retiredOperatorDiagnosticsReady1Path))) {
    findings.push({
      path: retiredOperatorDiagnosticsReady1Path,
      message: "READY1-era implementation must live under packages/operator-diagnostics/src/client-cutover; keep ready1 as a public export/wrapper name only",
    });
  }

  if (existsSync(join(rootDir, retiredOperatorDiagnosticsCoordinatorCutoverPath))) {
    findings.push({
      path: retiredOperatorDiagnosticsCoordinatorCutoverPath,
      message: "Coordinator cutover implementation must live under packages/operator-diagnostics/src/workflow-cutover; keep coordinator-cutover as a public export/wrapper name only",
    });
  }

  if (existsSync(join(rootDir, retiredOperatorDiagnosticsBootstrapPlatformPath))) {
    findings.push({
      path: retiredOperatorDiagnosticsBootstrapPlatformPath,
      message: "Local environment config implementation must live under packages/operator-diagnostics/src/local-environment; keep bootstrap-platform as a public export/wrapper name only",
    });
  }

  for (const path of retiredOperatorDiagnosticsProductHealthFiles) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "Product-health implementation must live under packages/operator-diagnostics/src/product-health; keep product-health-* as public export/wrapper names only",
      });
    }
  }

  for (const path of retiredOperatorDiagnosticsProductHealthTestFiles) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "Product-health tests must live under packages/operator-diagnostics/tests/product-health; keep product-health-* as public export/wrapper names only",
      });
    }
  }

  for (const path of retiredOperatorDiagnosticsProductDoctorPaths) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "Product-doctor implementation and tests must live under packages/operator-diagnostics/src/product-doctor and packages/operator-diagnostics/tests/product-doctor; keep product-doctor as a public export/wrapper name only",
      });
    }
  }

  for (const path of retiredOperatorDiagnosticsShimFiles) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "Operator diagnostics feature entrypoints must live in feature index files; keep package-root files as public export/wrapper names only",
      });
    }
  }

  for (const path of retiredOperatorDiagnosticsWorkspaceToolingPaths) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "Workspace install/package-tests implementation must live under packages/workspace-tooling; operator-diagnostics must not retain duplicate wrappers or tests",
      });
    }
  }

  for (const path of retiredOperatorDiagnosticsWorkerRuntimePaths) {
    if (existsSync(join(rootDir, path))) {
      findings.push({
        path,
        message: "Worker runtime task/event update implementation and tests must live under packages/worker-runtime; keep operator-diagnostics worker-runtime as a compatibility wrapper only",
      });
    }
  }

  for (const path of walkSourceFiles(operatorDiagnosticsProbeSourceRoot)) {
    const content = read(path);
    if (operatorDiagnosticsPackageSelfImportPattern.test(content)) {
      findings.push({
        path,
        message: "operator-diagnostics internals must use package-local relative imports, not the package root export",
      });
    }

    if (path === operatorDiagnosticsProbeOwnerPath) {
      continue;
    }

    if (content.includes("fetch(")) {
      findings.push({
        path,
        message: "operator-side HTTP/readiness probes must go through packages/operator-diagnostics/src/operator-http.ts",
      });
    }
  }

  return findings;
}
