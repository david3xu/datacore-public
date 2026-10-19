import { describe, expect, test } from "bun:test";

import {
  DECISION_STATUS,
  isDecisionStatus,
} from "@datacore/lifecycle-vocabulary";

import {
  filterNonSupersededDecisions,
  partitionDecisions,
  resolveDecisionStatus,
  resolveDecisionStatuses,
} from "../../src/features/decisions/supersession.ts";

describe("decision supersession projection", () => {
  test("legacy decisions without status fields default to effective", () => {
    const records = [{ eventId: "d1", context: {} }];
    expect(resolveDecisionStatus(records, "d1")).toBe(DECISION_STATUS.effective);
  });

  test("supersedes_event_id marks the prior decision as superseded", () => {
    const records = [
      { eventId: "d1", context: {} },
      {
        eventId: "d2",
        context: { supersedes_event_id: "d1" },
      },
    ];

    expect(resolveDecisionStatus(records, "d1")).toBe(DECISION_STATUS.superseded);
    expect(resolveDecisionStatus(records, "d2")).toBe(DECISION_STATUS.effective);
  });

  test("explicit decision_status superseded wins over missing chain metadata", () => {
    const records = [
      {
        eventId: "d1",
        context: { decision_status: "superseded" },
      },
    ];

    expect(resolveDecisionStatus(records, "d1")).toBe(DECISION_STATUS.superseded);
  });

  test("filterNonSupersededDecisions excludes implied and explicit superseded rows", () => {
    const records = [
      { eventId: "d1", context: {} },
      {
        eventId: "d2",
        context: { supersedes_event_id: "d1", decision_status: "effective" },
      },
      {
        eventId: "d3",
        context: { decision_status: "open" },
      },
    ];

    expect(filterNonSupersededDecisions(records).map((row) => row.eventId)).toEqual([
      "d2",
      "d3",
    ]);
  });

  test("partitionDecisions splits effective and superseded views", () => {
    const records = [
      { eventId: "d1", context: {} },
      {
        eventId: "d2",
        context: { supersedes_event_id: "d1" },
      },
    ];

    const { effective, superseded } = partitionDecisions(records);
    expect(effective.map((row) => row.eventId)).toEqual(["d2"]);
    expect(superseded.map((row) => row.eventId)).toEqual(["d1"]);
  });

  test("declared open and provisional statuses pass through when not superseded", () => {
    const records = [
      { eventId: "d1", context: { decision_status: "open" } },
      { eventId: "d2", context: { decision_status: "provisional" } },
    ];

    const statuses = resolveDecisionStatuses(records);
    expect(statuses.get("d1")).toBe(DECISION_STATUS.open);
    expect(statuses.get("d2")).toBe(DECISION_STATUS.provisional);
  });
});

describe("decision status vocabulary", () => {
  test("isDecisionStatus accepts ADR 0023 enum values", () => {
    for (const status of Object.values(DECISION_STATUS)) {
      expect(isDecisionStatus(status)).toBe(true);
    }

    expect(isDecisionStatus("archived")).toBe(false);
  });
});
