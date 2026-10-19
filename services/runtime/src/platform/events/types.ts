export const SUPPORTED_EVENT_TYPES = [
  "note",
  "conversation",
  "session_briefing",
  "decision",
  "lesson",
  "question",
  "answer",
  "coordination_claimed",
  "coordination_dispatch_requested",
  "coordination_dispatched",
  "coordination_failed",
  "coordination_escalated",
  "coordination_recovered",
  "gateway_request_recorded",
  "gateway_policy_denied",
  "gateway_usage_recorded",
  "gateway_redaction_applied",
  "worker_session",
  "project_register",
  "doc_node",
  "doc_edge",
  "code_node",
  "code_edge",
  "bridge_edge",
  "ledger_create",
  "ledger_revise",
  "ledger_link",
  "ledger_close",
  "task_start",
  "task_update",
  "task_action_request",
  "task_review_verdict",
  "task_complete",
  "task_block",
  "task_fail",
] as const;

export const DISPATCH_INTENT_EVENT_TYPE = "coordination_dispatch_requested";

export const GRAPH_EVENT_TYPES = [
  "project_register",
  "doc_node",
  "doc_edge",
  "code_node",
  "code_edge",
  "bridge_edge",
] as const;

export type GraphEventType = (typeof GRAPH_EVENT_TYPES)[number];

export function isGraphEventType(value: string): value is GraphEventType {
  return (GRAPH_EVENT_TYPES as readonly string[]).includes(value);
}

export const TASK_EVENT_TYPES = [
  "task_start",
  "task_update",
  "task_action_request",
  "task_review_verdict",
  "task_complete",
  "task_block",
  "task_fail",
] as const;

export const ACTIVITY_EVENT_TYPES = [
  "note",
  "conversation",
  "session_briefing",
  "question",
  "answer",
] as const;
