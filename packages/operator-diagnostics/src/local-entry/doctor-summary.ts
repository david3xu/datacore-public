// Compose Local Entry doctor verdicts and write the summary artifact.
import {
  jsonObjectOrEmpty,
  readJsonObject,
  writeJsonAndLog,
  type JsonObject,
} from "../json.ts";

interface DoctorSummaryOptions {
  readonly outputPath: string;
  readonly statusPath: string;
  readonly doctorSummaryPath: string;
  readonly bundleScanPath: string;
  readonly claudeCodeAuditStatus: string;
  readonly claudeCodeAuditPath?: string;
}

export function createDoctorSummary(options: DoctorSummaryOptions): JsonObject {
  const statusPayload = readJsonObject(options.statusPath) ?? { status: "blocked" };
  const doctorPayload = readJsonObject(options.doctorSummaryPath) ?? { verdict: "blocked" };
  const bundlePayload = jsonObjectOrEmpty(readJsonObject(options.bundleScanPath));

  let verdict = "ready";
  if (statusPayload.status !== "ok") {
    verdict = "blocked";
  } else if (doctorPayload.verdict !== "ready" && doctorPayload.verdict !== "warning") {
    verdict = "blocked";
  } else if (doctorPayload.verdict === "warning") {
    verdict = "warning";
  }

  return {
    verdict,
    basic_local_entry_status: options.statusPath,
    product_doctor_summary: options.doctorSummaryPath,
    support_bundle_scan: options.bundleScanPath,
    support_bundle: bundlePayload.bundle,
    claude_code_audit: options.claudeCodeAuditPath && options.claudeCodeAuditPath.length > 0 ? options.claudeCodeAuditPath : null,
    claude_code_audit_status: options.claudeCodeAuditStatus,
  };
}

export function writeDoctorSummary(options: DoctorSummaryOptions): number {
  const payload = createDoctorSummary(options);
  writeJsonAndLog(options.outputPath, payload);
  return payload.verdict === "ready" || payload.verdict === "warning" ? 0 : 2;
}
