import { isJsonObject, type JsonObject } from "./json.ts";

export const RUNTIME_MCP_PATH = "/mcp";
export const RUNTIME_MCP_JSON_RPC_VERSION = "2.0";
export const RUNTIME_MCP_PROTOCOL_VERSION = "2024-11-05";
export const RUNTIME_MCP_METHOD_INITIALIZE = "initialize";
export const RUNTIME_MCP_METHOD_TOOLS_CALL = "tools/call";
export const RUNTIME_MCP_METHOD_TOOLS_LIST = "tools/list";
export const RUNTIME_MCP_NOTIFICATION_INITIALIZED = "notifications/initialized";

export function isRuntimeMcpJsonRpcMessage(value: unknown): value is JsonObject {
  return isJsonObject(value) && value.jsonrpc === RUNTIME_MCP_JSON_RPC_VERSION;
}

export const MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR = "coordinator_operator";
export const MCP_TOOL_BUNDLE_FRONT_DOOR = "front_door";
export const MCP_TOOL_BUNDLE_GRAPH_SPECIALIST = "graph_specialist";
export const MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER = "implementation_worker";
export const MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR = "lifecycle_operator";
export const MCP_TOOL_BUNDLE_MEMORY_SPECIALIST = "memory_specialist";
export const MCP_TOOL_BUNDLE_REVIEW_WORKER = "review_worker";

export const MCP_TOOL_BUNDLES_ALL = [
  MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR,
  MCP_TOOL_BUNDLE_FRONT_DOOR,
  MCP_TOOL_BUNDLE_GRAPH_SPECIALIST,
  MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
  MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
  MCP_TOOL_BUNDLE_MEMORY_SPECIALIST,
  MCP_TOOL_BUNDLE_REVIEW_WORKER,
] as const;

export type McpToolBundle = typeof MCP_TOOL_BUNDLES_ALL[number];

export const MCP_TOOL_APPEND_GRAPH_EVENT = "append_graph_event";
export const MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT = "append_graph_event_idempotent";
export const MCP_TOOL_CLAIM_TASK = "claim_task";
export const MCP_TOOL_CLOSE_PLANNING_LEDGER = "close_planning_ledger";
export const MCP_TOOL_CONTINUE_TASK = "continue_task";
export const MCP_TOOL_CREATE_PLANNING_LEDGER = "create_planning_ledger";
export const MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER =
  "create_task_from_planning_ledger";
export const MCP_TOOL_FRONT_DOOR_BRIEFING = "front_door_briefing";
export const MCP_TOOL_EXPLAIN_TASK_BLOCKERS = "explain_task_blockers";
export const MCP_TOOL_FRONT_DOOR_HEALTH_OF = "front_door_health_of";
export const MCP_TOOL_FRONT_DOOR_NEXT_ACTION_OF = "front_door_next_action_of";
export const MCP_TOOL_PREPARE_CLOSE_TRANSITION = "prepare_close_transition";
export const MCP_TOOL_PREPARE_EXECUTION_TRANSITION = "prepare_execution_transition";
export const MCP_TOOL_CLOSE_HANDOFF_OF = "close_handoff_of";
export const MCP_TOOL_PROJECT_NEXT_WORK_SET = "project_next_work_set";
export const MCP_TOOL_PROJECT_STAFFING_DASHBOARD = "project_staffing_dashboard";
export const MCP_TOOL_PROJECT_WORKFLOW_QUEUE = "project_workflow_queue";
export const MCP_TOOL_REVIEW_HANDOFF_EVIDENCE = "review_handoff_evidence";
export const MCP_TOOL_RESUME_REWORK_FLOW = "resume_rework_flow";
export const MCP_TOOL_PREPARE_REVIEW_FLOW = "prepare_review_flow";
export const MCP_TOOL_REVIEW_HANDOFF_OF = "review_handoff_of";
export const MCP_TOOL_SHAPE_TASK_FOR_EXECUTION = "shape_task_for_execution";
export const MCP_TOOL_GET_FACTS = "get_facts";
export const MCP_TOOL_GET_PROJECT_GRAPH_EVENTS = "get_project_graph_events";
export const MCP_TOOL_GET_PROJECT_GRAPH_GAPS = "get_project_graph_gaps";
export const MCP_TOOL_GET_PROJECT_GRAPH_HISTORY = "get_project_graph_history";
export const MCP_TOOL_GET_PROJECT_GRAPH_NEIGHBORHOOD = "get_project_graph_neighborhood";
export const MCP_TOOL_GET_PROJECT_GRAPH_SNAPSHOT = "get_project_graph_snapshot";
export const MCP_TOOL_GET_MEMORY_COMPRESSION_CANDIDATES =
  "get_memory_compression_candidates";
export const MCP_TOOL_GET_PLANNING_LEDGERS = "get_planning_ledgers";
export const MCP_TOOL_GET_QUESTIONS = "get_questions";
export const MCP_TOOL_GET_TASKS = "get_tasks";
export const MCP_TOOL_GET_TASK_TEAM_STATE = "get_task_team_state";
export const MCP_TOOL_GET_WORKERS = "get_workers";
export const MCP_TOOL_GET_WORKFLOW_TEMPLATES = "get_workflow_templates";
export const MCP_TOOL_INSTANTIATE_TEMPLATE = "instantiate_template";
export const MCP_TOOL_LINK_PLANNING_LEDGER = "link_planning_ledger";
export const MCP_TOOL_LOG_EVENT = "log_event";
export const MCP_TOOL_MEMORY_COMPRESS = "memory_compress";
export const MCP_TOOL_RECORD_REVIEW_VERDICT = "record_review_verdict";
export const MCP_TOOL_RECONCILE_REVIEW_TASK = "reconcile_review_task";
export const MCP_TOOL_REGISTER_PROJECT_GRAPH = "register_project_graph";
export const MCP_TOOL_RELEASE_TASK_CLAIM = "release_task_claim";
export const MCP_TOOL_REQUEST_REWORK = "request_rework";
export const MCP_TOOL_REQUEST_TASK_ACTION = "request_task_action";
export const MCP_TOOL_REVISE_PLANNING_LEDGER = "revise_planning_ledger";
export const MCP_TOOL_SEARCH = "search";
export const MCP_TOOL_SEND_TO_REVIEW = "send_to_review";
export const MCP_TOOL_START_LIFECYCLE_WORK = "start_lifecycle_work";
export const MCP_TOOL_START_TASK = "start_task";
export const MCP_TOOL_UPDATE_TASK = "update_task";
export const MCP_TOOL_WAKE_WORKER = "wake_worker";
export const MCP_TOOL_WARM_START = "warm_start";
export const MCP_TOOL_WORKER_SESSION_EVICT_STALE = "worker_session_evict_stale";

export const RUNTIME_MCP_TOOLS_ALL = [
  MCP_TOOL_APPEND_GRAPH_EVENT,
  MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT,
  MCP_TOOL_CLAIM_TASK,
  MCP_TOOL_CLOSE_PLANNING_LEDGER,
  MCP_TOOL_CONTINUE_TASK,
  MCP_TOOL_CREATE_PLANNING_LEDGER,
  MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
  MCP_TOOL_EXPLAIN_TASK_BLOCKERS,
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_FRONT_DOOR_HEALTH_OF,
  MCP_TOOL_FRONT_DOOR_NEXT_ACTION_OF,
  MCP_TOOL_CLOSE_HANDOFF_OF,
  MCP_TOOL_PREPARE_CLOSE_TRANSITION,
  MCP_TOOL_PREPARE_EXECUTION_TRANSITION,
  MCP_TOOL_PROJECT_NEXT_WORK_SET,
  MCP_TOOL_PROJECT_STAFFING_DASHBOARD,
  MCP_TOOL_PROJECT_WORKFLOW_QUEUE,
  MCP_TOOL_REVIEW_HANDOFF_EVIDENCE,
  MCP_TOOL_RESUME_REWORK_FLOW,
  MCP_TOOL_PREPARE_REVIEW_FLOW,
  MCP_TOOL_REVIEW_HANDOFF_OF,
  MCP_TOOL_SHAPE_TASK_FOR_EXECUTION,
  MCP_TOOL_GET_FACTS,
  MCP_TOOL_GET_PROJECT_GRAPH_EVENTS,
  MCP_TOOL_GET_PROJECT_GRAPH_GAPS,
  MCP_TOOL_GET_PROJECT_GRAPH_HISTORY,
  MCP_TOOL_GET_PROJECT_GRAPH_NEIGHBORHOOD,
  MCP_TOOL_GET_PROJECT_GRAPH_SNAPSHOT,
  MCP_TOOL_GET_MEMORY_COMPRESSION_CANDIDATES,
  MCP_TOOL_GET_PLANNING_LEDGERS,
  MCP_TOOL_GET_QUESTIONS,
  MCP_TOOL_GET_TASKS,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_GET_WORKERS,
  MCP_TOOL_GET_WORKFLOW_TEMPLATES,
  MCP_TOOL_INSTANTIATE_TEMPLATE,
  MCP_TOOL_LINK_PLANNING_LEDGER,
  MCP_TOOL_LOG_EVENT,
  MCP_TOOL_MEMORY_COMPRESS,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_RECONCILE_REVIEW_TASK,
  MCP_TOOL_REGISTER_PROJECT_GRAPH,
  MCP_TOOL_RELEASE_TASK_CLAIM,
  MCP_TOOL_REQUEST_REWORK,
  MCP_TOOL_REQUEST_TASK_ACTION,
  MCP_TOOL_REVISE_PLANNING_LEDGER,
  MCP_TOOL_SEARCH,
  MCP_TOOL_SEND_TO_REVIEW,
  MCP_TOOL_START_LIFECYCLE_WORK,
  MCP_TOOL_START_TASK,
  MCP_TOOL_UPDATE_TASK,
  MCP_TOOL_WAKE_WORKER,
  MCP_TOOL_WARM_START,
  MCP_TOOL_WORKER_SESSION_EVICT_STALE,
] as const;
