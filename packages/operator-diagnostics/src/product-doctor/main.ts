import { join } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { parseProductDoctorArgs, type DoctorArgs } from "./args";
import { Doctor } from "./doctor";
import { finalizeDoctorRun } from "./finalize";
import { runClientAuditGate, runCutoverReportGate, runProductHealthGate, runReadinessGates } from "./gates";
import { deriveExpectedMcpUrl } from "./urls";
import { runtimeBaseUrlFromMcpUrl } from "../http/urls.ts";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { writeJson } from "../json.ts";
import { resetDirectory } from "../files.ts";
import { resolvePath } from "../paths.ts";
import { utcNow } from "../time.ts";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let args: DoctorArgs;
  try {
    args = parseProductDoctorArgs(argv);
  } catch (error) {
    console.error(errorMessage(error));
    return 2;
  }

  const outDir = resolvePath(args.outDir);
  resetDirectory(outDir);
  const doctor = new Doctor(outDir, args.ci);
  const expectedMcpUrl = deriveExpectedMcpUrl(args.expectedMcpUrl);
  const runtimeUrl = args.runtimeUrl || process.env.DATACORE_PRODUCT_DOCTOR_RUNTIME_URL || runtimeBaseUrlFromMcpUrl(expectedMcpUrl);
  const workspaceRoot = resolvePath(args.workspaceRoot);
  const claudeProjectPath = resolvePath(args.claudeProjectPath);

  writeJson(join(outDir, "doctor-config.json"), {
    generated_at: utcNow(),
    mode: args.mode,
    expected_mcp_url: expectedMcpUrl,
    runtime_url: runtimeUrl,
    coordinator_url: args.coordinatorUrl,
    gateway_url: args.gatewayUrl,
    workspace_root: workspaceRoot,
    claude_project_path: claudeProjectPath,
  });

  runProductHealthGate(doctor, args, outDir);
  await runReadinessGates(doctor, args, runtimeUrl);
  runCutoverReportGate(doctor, args, outDir, runtimeUrl);
  runClientAuditGate(doctor, args, outDir, expectedMcpUrl, workspaceRoot, claudeProjectPath);

  const { bundlePath, finalOk, summary } = finalizeDoctorRun(doctor, outDir);
  console.log("== Product doctor summary ==");
  console.log(prettyJson(summary));
  console.log(`support_bundle=${bundlePath}`);
  return summary.verdict === "blocked" || !finalOk ? 1 : 0;
}
