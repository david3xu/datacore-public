import { describe, expect, test } from "bun:test";

import {
  PLANNING_LEDGER_EVENT_TYPES,
  PLANNING_LEDGER_ITEM_STATUSES,
  PLANNING_LEDGER_LINK_TYPES,
  PLANNING_LEDGER_STATUSES,
  isPlanningLedgerEventType,
  isPlanningLedgerItemStatus,
  isPlanningLedgerLinkType,
  isPlanningLedgerStatus,
} from "@datacore/lifecycle-vocabulary";

describe("@datacore/lifecycle-vocabulary planning ledger", () => {
  test("exports canonical planning-ledger vocabularies", () => {
    expect(PLANNING_LEDGER_EVENT_TYPES).toEqual([
      "ledger_create",
      "ledger_revise",
      "ledger_link",
      "ledger_close",
    ]);
    expect(PLANNING_LEDGER_STATUSES).toEqual(["open", "closed", "abandoned"]);
    expect(PLANNING_LEDGER_ITEM_STATUSES).toEqual([
      "open",
      "blocked",
      "done",
      "abandoned",
    ]);
    expect(PLANNING_LEDGER_LINK_TYPES).toEqual([
      "task",
      "decision",
      "evidence_event",
      "review_verdict",
      "rework_task",
      "lesson",
      "worker_session",
      "front_door_session",
    ]);
  });

  test("guards accept only declared planning-ledger values", () => {
    expect(isPlanningLedgerEventType("ledger_create")).toBe(true);
    expect(isPlanningLedgerEventType("task_start")).toBe(false);
    expect(isPlanningLedgerStatus("open")).toBe(true);
    expect(isPlanningLedgerStatus("blocked")).toBe(false);
    expect(isPlanningLedgerItemStatus("blocked")).toBe(true);
    expect(isPlanningLedgerItemStatus("in_progress")).toBe(false);
    expect(isPlanningLedgerLinkType("review_verdict")).toBe(true);
    expect(isPlanningLedgerLinkType("pull_request")).toBe(false);
  });

  test("planning-ledger vocabularies remain immutable", () => {
    for (const values of [
      PLANNING_LEDGER_EVENT_TYPES,
      PLANNING_LEDGER_STATUSES,
      PLANNING_LEDGER_ITEM_STATUSES,
      PLANNING_LEDGER_LINK_TYPES,
    ]) {
      expect(Object.isFrozen(values)).toBe(true);
    }
  });
});
