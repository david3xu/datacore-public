// Build the Local Entry doctor command plan and run its checks in order.
import { join, resolve } from "node:path";
import {
  basicLocalEntryStatusScriptPath,
  claudeCodeCutoverClientArguments,
  cutoverAuditBundleScriptPath,
  PRODUCT_DOCTOR_BASE_FLAGS,
  PRODUCT_DOCTOR_MODE,
  defaultClaudeCodeAuditDir,
  productDoctorScriptPath,
} from "./constants";
import { runInheritedCommand } from "../process.ts";
import { writeDoctorSummary } from "./doctor-summary";
import { loadRootEnvValues } from "./root-env";
import { resolveBasicLocalEntryEndpoints } from "./runtime-endpoints";

interface DoctorRunOptions {
  readonly rootDir: string;
  readonly artifactDir: string;
  readonly doctorDir: string;
  readonly checkLiveConfig: boolean;
  readonly checkClaudeCode: boolean;
  readonly ci: boolean;
  readonly skipProductHealth: boolean;
}

interface DoctorRunPlan {
  readonly statusCommand: readonly string[];
  readonly productDoctorCommand: readonly string[];
  readonly claudeCodeAuditCommand: readonly string[] | null;
  readonly summaryPath: string;
  readonly statusPath: string;
  readonly doctorSummaryPath: string;
  readonly bundleScanPath: string;
  readonly claudeCodeAuditPath: string | null;
}

export function createDoctorRunPlan(options: DoctorRunOptions): DoctorRunPlan {
  const envValues = loadRootEnvValues(options.rootDir);
  const endpoints = resolveBasicLocalEntryEndpoints(envValues);
  const workspaceRoot = resolve(options.rootDir, "..");

  const statusCommand = [
    "bash",
    basicLocalEntryStatusScriptPath(options.rootDir),
    "--output-dir",
    options.artifactDir,
    ...(options.checkLiveConfig ? ["--check-live-config"] : []),
  ];

  const productDoctorCommand = [
    "bash",
    productDoctorScriptPath(options.rootDir),
    "--out-dir",
    options.doctorDir,
    "--mode",
    PRODUCT_DOCTOR_MODE,
    ...PRODUCT_DOCTOR_BASE_FLAGS,
    "--expected-mcp-url",
    endpoints.runtimeMcpUrl,
    "--runtime-url",
    endpoints.runtimeBaseUrl,
    "--coordinator-url",
    endpoints.coordinatorBaseUrl,
    "--gateway-url",
    endpoints.gatewayBaseUrl,
    "--workspace-root",
    workspaceRoot,
    "--claude-project-path",
    workspaceRoot,
    ...(options.skipProductHealth ? ["--skip-product-health"] : []),
    ...(options.ci ? ["--ci"] : []),
  ];

  const claudeCodeAuditDir = defaultClaudeCodeAuditDir(options.artifactDir);
  const claudeCodeAuditCommand = options.checkClaudeCode
    ? [
        "bash",
        cutoverAuditBundleScriptPath(options.rootDir),
        "--expected-url",
        endpoints.runtimeMcpUrl,
        "--workspace-root",
        workspaceRoot,
        "--claude-project-path",
        workspaceRoot,
        ...claudeCodeCutoverClientArguments(),
        "--output-dir",
        claudeCodeAuditDir,
      ]
    : null;

  return {
    statusCommand,
    productDoctorCommand,
    claudeCodeAuditCommand,
    summaryPath: join(options.artifactDir, "doctor-summary.json"),
    statusPath: join(options.artifactDir, "status.json"),
    doctorSummaryPath: join(options.doctorDir, "summary.json"),
    bundleScanPath: join(options.doctorDir, "support-bundle-scan.json"),
    claudeCodeAuditPath: options.checkClaudeCode ? join(claudeCodeAuditDir, "summary.json") : null,
  };
}

export async function runBasicLocalEntryDoctor(options: DoctorRunOptions): Promise<number> {
  const plan = createDoctorRunPlan(options);

  const statusExit = await runInheritedCommand(plan.statusCommand, { cwd: options.rootDir });
  if (statusExit !== 0) return statusExit;

  const productDoctorExit = await runInheritedCommand(plan.productDoctorCommand, { cwd: options.rootDir });
  if (productDoctorExit !== 0) return productDoctorExit;

  if (plan.claudeCodeAuditCommand) {
    const auditExit = await runInheritedCommand(plan.claudeCodeAuditCommand, { cwd: options.rootDir });
    if (auditExit !== 0) return auditExit;
  }

  return writeDoctorSummary({
    outputPath: plan.summaryPath,
    statusPath: plan.statusPath,
    doctorSummaryPath: plan.doctorSummaryPath,
    bundleScanPath: plan.bundleScanPath,
    claudeCodeAuditStatus: plan.claudeCodeAuditCommand ? "ok" : "skipped",
    claudeCodeAuditPath: plan.claudeCodeAuditPath || "",
  });
}
