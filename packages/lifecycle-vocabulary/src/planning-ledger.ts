import { isOneOf } from "./string-membership.ts";

export const PLANNING_LEDGER_EVENT_TYPES = Object.freeze([
  "ledger_create",
  "ledger_revise",
  "ledger_link",
  "ledger_close",
] as const);

export type PlanningLedgerEventType =
  (typeof PLANNING_LEDGER_EVENT_TYPES)[number];

export function isPlanningLedgerEventType(
  value: string,
): value is PlanningLedgerEventType {
  return isOneOf(value, PLANNING_LEDGER_EVENT_TYPES);
}

export const PLANNING_LEDGER_STATUSES = Object.freeze([
  "open",
  "closed",
  "abandoned",
] as const);

export type PlanningLedgerStatus =
  (typeof PLANNING_LEDGER_STATUSES)[number];

export function isPlanningLedgerStatus(
  value: string,
): value is PlanningLedgerStatus {
  return isOneOf(value, PLANNING_LEDGER_STATUSES);
}

export const PLANNING_LEDGER_ITEM_STATUSES = Object.freeze([
  "open",
  "blocked",
  "done",
  "abandoned",
] as const);

export type PlanningLedgerItemStatus =
  (typeof PLANNING_LEDGER_ITEM_STATUSES)[number];

export function isPlanningLedgerItemStatus(
  value: string,
): value is PlanningLedgerItemStatus {
  return isOneOf(value, PLANNING_LEDGER_ITEM_STATUSES);
}

export const PLANNING_LEDGER_LINK_TYPES = Object.freeze([
  "task",
  "decision",
  "evidence_event",
  "review_verdict",
  "rework_task",
  "lesson",
  "worker_session",
  "front_door_session",
] as const);

export type PlanningLedgerLinkType =
  (typeof PLANNING_LEDGER_LINK_TYPES)[number];

export function isPlanningLedgerLinkType(
  value: string,
): value is PlanningLedgerLinkType {
  return isOneOf(value, PLANNING_LEDGER_LINK_TYPES);
}
