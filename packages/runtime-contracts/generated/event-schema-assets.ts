// Generated from Runtime event schemas and types.ts. Do not edit.

import schema0 from "./event-schemas/_envelope.json";
import schema1 from "./event-schemas/_ledger-context.json";
import schema2 from "./event-schemas/_memory-context.json";
import schema3 from "./event-schemas/_task-context.json";
import schema4 from "./event-schemas/answer.json";
import schema5 from "./event-schemas/bridge_edge.json";
import schema6 from "./event-schemas/code_edge.json";
import schema7 from "./event-schemas/code_node.json";
import schema8 from "./event-schemas/conversation.json";
import schema9 from "./event-schemas/decision.json";
import schema10 from "./event-schemas/doc_edge.json";
import schema11 from "./event-schemas/doc_node.json";
import schema12 from "./event-schemas/ledger_close.json";
import schema13 from "./event-schemas/ledger_create.json";
import schema14 from "./event-schemas/ledger_link.json";
import schema15 from "./event-schemas/ledger_revise.json";
import schema16 from "./event-schemas/lesson.json";
import schema17 from "./event-schemas/note.json";
import schema18 from "./event-schemas/project_register.json";
import schema19 from "./event-schemas/question.json";
import schema20 from "./event-schemas/session_briefing.json";
import schema21 from "./event-schemas/task_action_request.json";
import schema22 from "./event-schemas/task_block.json";
import schema23 from "./event-schemas/task_complete.json";
import schema24 from "./event-schemas/task_fail.json";
import schema25 from "./event-schemas/task_review_verdict.json";
import schema26 from "./event-schemas/task_start.json";
import schema27 from "./event-schemas/task_update.json";
import schema28 from "./event-schemas/worker_session.json";

export const RUNTIME_GRAPH_EVENT_TYPES = [
  "project_register",
  "doc_node",
  "doc_edge",
  "code_node",
  "code_edge",
  "bridge_edge",
] as const;

export const RUNTIME_SUPPORTED_EVENT_TYPES = [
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

export const RUNTIME_TASK_EVENT_TYPES = [
  "task_start",
  "task_update",
  "task_action_request",
  "task_review_verdict",
  "task_complete",
  "task_block",
  "task_fail",
] as const;

export const RUNTIME_EVENT_SCHEMA_ASSETS = {
  "event-schemas/_envelope.json": schema0,
  "event-schemas/_ledger-context.json": schema1,
  "event-schemas/_memory-context.json": schema2,
  "event-schemas/_task-context.json": schema3,
  "event-schemas/answer.json": schema4,
  "event-schemas/bridge_edge.json": schema5,
  "event-schemas/code_edge.json": schema6,
  "event-schemas/code_node.json": schema7,
  "event-schemas/conversation.json": schema8,
  "event-schemas/decision.json": schema9,
  "event-schemas/doc_edge.json": schema10,
  "event-schemas/doc_node.json": schema11,
  "event-schemas/ledger_close.json": schema12,
  "event-schemas/ledger_create.json": schema13,
  "event-schemas/ledger_link.json": schema14,
  "event-schemas/ledger_revise.json": schema15,
  "event-schemas/lesson.json": schema16,
  "event-schemas/note.json": schema17,
  "event-schemas/project_register.json": schema18,
  "event-schemas/question.json": schema19,
  "event-schemas/session_briefing.json": schema20,
  "event-schemas/task_action_request.json": schema21,
  "event-schemas/task_block.json": schema22,
  "event-schemas/task_complete.json": schema23,
  "event-schemas/task_fail.json": schema24,
  "event-schemas/task_review_verdict.json": schema25,
  "event-schemas/task_start.json": schema26,
  "event-schemas/task_update.json": schema27,
  "event-schemas/worker_session.json": schema28,
} as const;
