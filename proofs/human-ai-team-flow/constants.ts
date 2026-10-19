import {
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_LOG_EVENT,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_START_TASK,
  MCP_TOOL_UPDATE_TASK,
  MCP_TOOL_WAKE_WORKER,
} from "@datacore/runtime-contracts/runtime-mcp";

export const REQUIRED_SUMMARY_FIELDS = [
  "project",
  "positive_task_id",
  "lifecycle_rework_task_id",
  "lifecycle_rework_review_task_id",
  "lifecycle_approve_task_id",
  "lifecycle_approve_review_task_id",
  "gateway_request_id",
  "front_door_mcp_config_path",
  "mcp_tools_list_path",
  "positive_get_task_team_state_path",
  "positive_update_task_path",
  "lifecycle_blocked_get_task_team_state_path",
  "lifecycle_rework_implementation_release_task_path",
  "lifecycle_rework_record_review_verdict_path",
  "lifecycle_rework_return_to_implementation_path",
  "lifecycle_approve_record_review_verdict_path",
  "lifecycle_approve_close_task_path",
  "gateway_allow_response_path",
] as const;

export const REQUIRED_TOOLS = [
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_START_TASK,
  MCP_TOOL_UPDATE_TASK,
  MCP_TOOL_WAKE_WORKER,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_LOG_EVENT,
] as const;
