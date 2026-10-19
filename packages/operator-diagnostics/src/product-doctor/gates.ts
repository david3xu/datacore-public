import { join } from "node:path";
import {
  bashScriptCommand,
  COORDINATOR_CUTOVER_REPORT_SCRIPT_PATH,
  CUTOVER_AUDIT_BUNDLE_SCRIPT_PATH,
  PRODUCT_HEALTH_SCRIPT_PATH,
} from "../script-surface";
import type { DoctorArgs } from "./args";
import { dockerComposeStatusCommand } from "./compose";
import { ROOT } from "./constants";
import { Doctor } from "./doctor";
import {
  jsonObjectOrEmpty,
  readJsonObject as readJson,
  writeJson,
} from "../json.ts";
import { readyUrlForBaseUrl } from "../http/urls.ts";
import {
  PRODUCT_HEALTH_ARTIFACT_DIRECTORY,
  PRODUCT_READINESS_ARTIFACT_FILES,
} from "../product-readiness/artifacts.ts";

function copySummaryArtifact(outDir: string, filename: string, sourcePath: string): void {
  writeJson(join(outDir, filename), jsonObjectOrEmpty(readJson(sourcePath)));
}

export async function runReadinessGates(doctor: Doctor, args: DoctorArgs, runtimeUrl: string): Promise<void> {
  await doctor.httpGate("runtime ready", readyUrlForBaseUrl(runtimeUrl), "blocked");

  if (args.mode === "full-platform") {
    await doctor.httpGate("coordinator ready", readyUrlForBaseUrl(args.coordinatorUrl), "blocked");
    await doctor.httpGate("gateway ready", readyUrlForBaseUrl(args.gatewayUrl), "blocked");
    const composeStatusCommand = dockerComposeStatusCommand();
    if (composeStatusCommand) doctor.commandGate("docker compose service status", composeStatusCommand, "blocked");
    else doctor.record("docker compose service status", "fail", "warning", "docker compose status command not available on this machine", { skipped: true });
    return;
  }

  doctor.record("coordinator ready", "pass", "info", "skipped in runtime-front-door mode; Runtime MCP is the supported live front door", { url: readyUrlForBaseUrl(args.coordinatorUrl), skipped: true });
  doctor.record("gateway ready", "pass", "info", "skipped in runtime-front-door mode; Gateway is not required for the narrow MCP front door", { url: readyUrlForBaseUrl(args.gatewayUrl), skipped: true });
  doctor.record("docker compose service status", "pass", "info", "skipped in runtime-front-door mode; compose service topology is optional for this doctor claim", { skipped: true });
}

export function runProductHealthGate(doctor: Doctor, args: DoctorArgs, outDir: string): void {
  if (!args.skipProductHealth) {
    const command = bashScriptCommand(PRODUCT_HEALTH_SCRIPT_PATH, ["--quick"]);
    if (args.ci) command.push("--ci");
    doctor.commandGate("product health quick lane", command, "blocked");
    copySummaryArtifact(
      outDir,
      "product-health-summary.json",
      join(ROOT, PRODUCT_HEALTH_ARTIFACT_DIRECTORY, PRODUCT_READINESS_ARTIFACT_FILES.summary),
    );
    return;
  }

  doctor.record("product health quick lane", "pass", "warning", "skipped by operator request", { skipped: true });
}

export function runCutoverReportGate(doctor: Doctor, args: DoctorArgs, outDir: string, runtimeUrl: string): void {
  if (args.mode !== "full-platform") {
    return;
  }

  if (args.skipCutoverReport) {
    doctor.record("coordinator workflow cutover report", "pass", "info", "skipped by operator request", { skipped: true });
    return;
  }

  if (!process.env.DATACORE_RUNTIME_BEARER_TOKEN) {
    doctor.record("coordinator workflow cutover report", "fail", "warning", "skipped; DATACORE_RUNTIME_BEARER_TOKEN is not set for the full-platform cutover report", { skipped: true });
    return;
  }

  const cutoverProject = process.env.DATACORE_CUTOVER_PROJECT?.trim();
  if (!cutoverProject) {
    doctor.record("coordinator workflow cutover report", "fail", "blocked", "skipped; DATACORE_CUTOVER_PROJECT must be set explicitly", { skipped: true });
    return;
  }

  const cutoverDir = join(outDir, "coordinator-cutover-report");
  const command = bashScriptCommand(COORDINATOR_CUTOVER_REPORT_SCRIPT_PATH, [
    "--output-dir",
    cutoverDir,
    "--project",
    cutoverProject,
  ]);
  if (process.env.DATACORE_CUTOVER_SINCE) command.push("--since", process.env.DATACORE_CUTOVER_SINCE);
  if (process.env.DATACORE_CUTOVER_UNTIL) command.push("--until", process.env.DATACORE_CUTOVER_UNTIL);
  if (process.env.DATACORE_CUTOVER_MIN_DAYS) command.push("--min-days", process.env.DATACORE_CUTOVER_MIN_DAYS);
  if (process.env.DATACORE_CUTOVER_FALLBACK_LOG) command.push("--fallback-log", process.env.DATACORE_CUTOVER_FALLBACK_LOG);
  if (runtimeUrl) command.push("--runtime-url", runtimeUrl);
  doctor.commandGate("coordinator workflow cutover report", command, "blocked");
  copySummaryArtifact(outDir, "coordinator-cutover-report-summary.json", join(cutoverDir, "summary.json"));
}

export function runClientAuditGate(
  doctor: Doctor,
  args: DoctorArgs,
  outDir: string,
  expectedMcpUrl: string,
  workspaceRoot: string,
  claudeProjectPath: string,
): void {
  if (args.skipClientAudit) {
    doctor.record("front-door client config audit", "pass", "info", "skipped by operator request", { skipped: true });
    return;
  }

  const clientAuditDir = join(outDir, "client-audit");
  const clientCommand = bashScriptCommand(CUTOVER_AUDIT_BUNDLE_SCRIPT_PATH, [
    "--expected-url",
    expectedMcpUrl,
    "--workspace-root",
    workspaceRoot,
    "--claude-project-path",
    claudeProjectPath,
    "--output-dir",
    clientAuditDir,
  ]);
  for (const client of args.client) clientCommand.push("--client", client);
  doctor.commandGate("front-door client config audit", clientCommand, "blocked");
  copySummaryArtifact(outDir, "client-audit-summary.json", join(clientAuditDir, "summary.json"));
}
