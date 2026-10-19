import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  assertBlockedLifecycleState,
  assertGatewayResponse,
  assertMcpConfig,
  assertRequiredTools,
  expectTaskId,
} from "./assertions";
import { jsonRpcStructuredContent, readArtifact, readJsonObject, resolvePath, stringField } from "./artifacts";
import { REQUIRED_SUMMARY_FIELDS } from "./constants";
import { createSummary } from "./summary";
import type { JsonObject, ValidateOptions } from "./types";

export function validateHumanAiTeamFlow(options: ValidateOptions): JsonObject {
  const frontSummaryPath = resolvePath(options.frontDoorSummaryPath);
  const summaryPath = resolvePath(options.summaryPath);
  const frontSummary = readJsonObject(frontSummaryPath);
  if (frontSummary.status !== "ok") throw new Error(`front-door proof summary is not ok: ${JSON.stringify(frontSummary.status)}`);
  const missingFields = REQUIRED_SUMMARY_FIELDS.filter((field) => !frontSummary[field]);
  if (missingFields.length > 0) throw new Error(`front-door proof summary is missing required fields: ${missingFields.join(", ")}`);

  const repoRoot = resolve(dirname(frontSummaryPath), "..", "..");
  assertMcpConfig(frontSummary, repoRoot);
  assertRequiredTools(frontSummary, repoRoot);

  const positiveTeamState = jsonRpcStructuredContent(frontSummary, repoRoot, "positive_get_task_team_state_path");
  const positiveUpdate = jsonRpcStructuredContent(frontSummary, repoRoot, "positive_update_task_path");
  const blockedState = jsonRpcStructuredContent(frontSummary, repoRoot, "lifecycle_blocked_get_task_team_state_path");
  const reworkRelease = jsonRpcStructuredContent(frontSummary, repoRoot, "lifecycle_rework_implementation_release_task_path");
  const reworkVerdict = jsonRpcStructuredContent(frontSummary, repoRoot, "lifecycle_rework_record_review_verdict_path");
  const reworkReturn = jsonRpcStructuredContent(frontSummary, repoRoot, "lifecycle_rework_return_to_implementation_path");
  const approveVerdict = jsonRpcStructuredContent(frontSummary, repoRoot, "lifecycle_approve_record_review_verdict_path");
  const approveClose = jsonRpcStructuredContent(frontSummary, repoRoot, "lifecycle_approve_close_task_path");
  const gatewayResponse = readArtifact(frontSummary, repoRoot, "gateway_allow_response_path");

  expectTaskId(positiveTeamState, stringField(frontSummary, "positive_task_id"), "positive team-state");
  expectTaskId(positiveUpdate, stringField(frontSummary, "positive_task_id"), "positive update");
  assertBlockedLifecycleState(blockedState);
  expectTaskId(reworkRelease, stringField(frontSummary, "lifecycle_rework_task_id"), "rework implementation release");
  if (reworkVerdict.accepted_verdict !== "rework_requested") throw new Error("rework review verdict did not record rework_requested");
  expectTaskId(reworkReturn, stringField(frontSummary, "lifecycle_rework_task_id"), "rework return");
  if (approveVerdict.accepted_verdict !== "approved") throw new Error("approval review verdict did not record approved");
  expectTaskId(approveClose, stringField(frontSummary, "lifecycle_approve_task_id"), "approval close");
  assertGatewayResponse(frontSummary, gatewayResponse);

  const summary = createSummary(frontSummaryPath, frontSummary);
  mkdirSync(dirname(summaryPath), { recursive: true });
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  return summary;
}
