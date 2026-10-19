import type { CliArgs, JsonObject } from "./common";
import { jsonObject, required, writeJson } from "./common";

export function extractJsonField(payload: unknown, field: string): string {
  const value = jsonObject(payload, "Expected JSON object on stdin")[field];
  if (typeof value !== "string" || value.length === 0) throw new Error(`Missing string field: ${field}`);
  return value;
}

export function writeFrontDoorConfig(path: string, runtimeUrl: string, token: string): void {
  writeJson(path, {
    mcpServers: {
      datacore: {
        type: "http",
        url: runtimeUrl,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  });
}

export function writeSummary(path: string, values: CliArgs): JsonObject {
  const payload = {
    status: "ok",
    runtime_url: required(values, "runtime-url"),
    project: required(values, "project"),
    positive_task_id: required(values, "positive-task-id"),
    negative_task_id: required(values, "negative-task-id"),
    negative_review_for_task_id: required(values, "negative-review-for-task-id"),
    lifecycle_blocked_task_id: required(values, "lifecycle-blocked-task-id"),
    lifecycle_rework_task_id: required(values, "lifecycle-rework-task-id"),
    lifecycle_rework_review_task_id: required(values, "lifecycle-rework-review-task-id"),
    lifecycle_approve_task_id: required(values, "lifecycle-approve-task-id"),
    lifecycle_approve_review_task_id: required(values, "lifecycle-approve-review-task-id"),
    gateway_request_id: required(values, "gateway-request-id"),
    front_door_mcp_config_path: required(values, "front-door-mcp-config-path"),
    mcp_initialize_path: required(values, "mcp-initialize-path"),
    mcp_tools_list_path: required(values, "mcp-tools-list-path"),
    positive_start_task_path: required(values, "positive-start-task-path"),
    positive_request_task_action_path: required(values, "positive-request-task-action-path"),
    positive_get_task_team_state_path: required(values, "positive-get-task-team-state-path"),
    positive_update_task_path: required(values, "positive-update-task-path"),
    negative_start_task_path: required(values, "negative-start-task-path"),
    negative_request_task_action_path: required(values, "negative-request-task-action-path"),
    negative_get_task_team_state_path: required(values, "negative-get-task-team-state-path"),
    lifecycle_blocked_start_task_path: required(values, "lifecycle-blocked-start-task-path"),
    lifecycle_blocked_get_task_team_state_path: required(values, "lifecycle-blocked-get-task-team-state-path"),
    lifecycle_blocked_release_task_path: required(values, "lifecycle-blocked-release-task-path"),
    lifecycle_rework_implementation_start_task_path: required(values, "lifecycle-rework-implementation-start-task-path"),
    lifecycle_rework_implementation_get_task_team_state_path: required(values, "lifecycle-rework-implementation-get-task-team-state-path"),
    lifecycle_rework_implementation_release_task_path: required(values, "lifecycle-rework-implementation-release-task-path"),
    lifecycle_rework_review_start_task_path: required(values, "lifecycle-rework-review-start-task-path"),
    lifecycle_rework_record_review_verdict_path: required(values, "lifecycle-rework-record-review-verdict-path"),
    lifecycle_rework_review_get_task_team_state_path: required(values, "lifecycle-rework-review-get-task-team-state-path"),
    lifecycle_rework_review_release_task_path: required(values, "lifecycle-rework-review-release-task-path"),
    lifecycle_rework_return_to_implementation_path: required(values, "lifecycle-rework-return-to-implementation-path"),
    lifecycle_approve_implementation_start_task_path: required(values, "lifecycle-approve-implementation-start-task-path"),
    lifecycle_approve_implementation_release_task_path: required(values, "lifecycle-approve-implementation-release-task-path"),
    lifecycle_approve_review_start_task_path: required(values, "lifecycle-approve-review-start-task-path"),
    lifecycle_approve_record_review_verdict_path: required(values, "lifecycle-approve-record-review-verdict-path"),
    lifecycle_approve_review_release_task_path: required(values, "lifecycle-approve-review-release-task-path"),
    lifecycle_approve_close_task_path: required(values, "lifecycle-approve-close-task-path"),
    gateway_allow_response_path: required(values, "gateway-allow-response-path"),
  };
  writeJson(path, payload);
  return payload;
}
