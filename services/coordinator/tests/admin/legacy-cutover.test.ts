import { describe, expect, test } from "bun:test";

import {
  buildLegacyCutoverReport,
  type LegacyFallbackRecord,
} from "../../src/admin/cutover/legacy-cutover.ts";
import type { RuntimeEventEnvelope } from "../../src/runtime/client.ts";

function makeEvent(
  type: string,
  timestamp: string,
  taskId: string,
): RuntimeEventEnvelope {
  return {
    content: `${type}:${taskId}`,
    context: {
      task_id: taskId,
      work_id: taskId,
    },
    eventId: `${type}-${taskId}-${timestamp}`,
    project: "ai-team",
    source: "coordinator-main",
    timestamp,
    type,
  };
}

function makeFallbackRecord(occurredAt: string): LegacyFallbackRecord {
  return {
    detail: "legacy fallback used",
    occurredAt,
    source: "operator",
  };
}

describe("buildLegacyCutoverReport", () => {
  test("returns ready when seven consecutive dispatch days exist with no fallback", () => {
    const events: RuntimeEventEnvelope[] = [];
    for (let day = 20; day <= 26; day += 1) {
      const date = `2026-04-${String(day).padStart(2, "0")}T10:00:00.000Z`;
      const taskId = `task-${day}`;
      events.push(makeEvent("coordination_claimed", date, taskId));
      events.push(makeEvent("coordination_dispatched", date, taskId));
      events.push(makeEvent("task_complete", date, taskId));
    }

    const report = buildLegacyCutoverReport({
      events,
      minConsecutiveDays: 7,
      since: "2026-04-20T00:00:00.000Z",
      until: "2026-04-26T23:59:59.999Z",
    });

    expect(report.verdict).toBe("ready");
    expect(report.recentDispatchStreak).toBe(7);
    expect(report.longestDispatchStreak).toBe(7);
    expect(report.totalDispatches).toBe(7);
    expect(report.terminalTaskCount).toBe(7);
  });

  test("returns not_ready when the dispatch streak has a gap", () => {
    const dates = [
      "2026-04-20T10:00:00.000Z",
      "2026-04-21T10:00:00.000Z",
      "2026-04-22T10:00:00.000Z",
      "2026-04-24T10:00:00.000Z",
      "2026-04-25T10:00:00.000Z",
      "2026-04-26T10:00:00.000Z",
    ];
    const events = dates.flatMap((timestamp, index) => {
      const taskId = `task-${index + 1}`;
      return [
        makeEvent("coordination_dispatched", timestamp, taskId),
        makeEvent("task_complete", timestamp, taskId),
      ];
    });

    const report = buildLegacyCutoverReport({
      events,
      minConsecutiveDays: 7,
    });

    expect(report.verdict).toBe("not_ready");
    expect(report.recentDispatchStreak).toBe(3);
    expect(report.longestDispatchStreak).toBe(3);
    expect(report.latestDispatchDate).toBe("2026-04-26");
  });

  test("returns not_ready when a fallback record exists inside the cutover window", () => {
    const events = [
      makeEvent("coordination_dispatched", "2026-04-20T10:00:00.000Z", "task-1"),
      makeEvent("coordination_dispatched", "2026-04-21T10:00:00.000Z", "task-2"),
      makeEvent("coordination_dispatched", "2026-04-22T10:00:00.000Z", "task-3"),
      makeEvent("coordination_dispatched", "2026-04-23T10:00:00.000Z", "task-4"),
      makeEvent("coordination_dispatched", "2026-04-24T10:00:00.000Z", "task-5"),
      makeEvent("coordination_dispatched", "2026-04-25T10:00:00.000Z", "task-6"),
      makeEvent("coordination_dispatched", "2026-04-26T10:00:00.000Z", "task-7"),
    ];

    const report = buildLegacyCutoverReport({
      events,
      fallbackRecords: [makeFallbackRecord("2026-04-24T09:30:00.000Z")],
      minConsecutiveDays: 7,
      since: "2026-04-20T00:00:00.000Z",
      until: "2026-04-26T23:59:59.999Z",
    });

    expect(report.verdict).toBe("not_ready");
    expect(report.recentDispatchStreak).toBe(7);
    expect(report.fallbackCount).toBe(1);
  });

  test("returns not_ready when any task fails during an otherwise clean dispatch streak", () => {
    const events: RuntimeEventEnvelope[] = [];
    for (let day = 20; day <= 26; day += 1) {
      const timestamp = `2026-04-${String(day).padStart(2, "0")}T10:00:00.000Z`;
      const taskId = `task-${day}`;
      events.push(makeEvent("coordination_dispatched", timestamp, taskId));
      events.push(makeEvent("task_complete", timestamp, taskId));
    }
    events.push(makeEvent("coordination_failed", "2026-04-24T11:00:00.000Z", "failed-task"));

    const report = buildLegacyCutoverReport({ events, minConsecutiveDays: 7 });

    expect(report.recentDispatchStreak).toBe(7);
    expect(report.fallbackCount).toBe(0);
    expect(report.daily.find((day) => day.date === "2026-04-24")?.failed).toBe(1);
    expect(report.verdict).toBe("not_ready");
  });

  test("returns not_ready when any task escalates during an otherwise clean dispatch streak", () => {
    const events: RuntimeEventEnvelope[] = [];
    for (let day = 20; day <= 26; day += 1) {
      const timestamp = `2026-04-${String(day).padStart(2, "0")}T10:00:00.000Z`;
      const taskId = `task-${day}`;
      events.push(makeEvent("coordination_dispatched", timestamp, taskId));
      events.push(makeEvent("task_complete", timestamp, taskId));
    }
    events.push(makeEvent("coordination_escalated", "2026-04-25T11:00:00.000Z", "escalated-task"));

    const report = buildLegacyCutoverReport({ events, minConsecutiveDays: 7 });

    expect(report.recentDispatchStreak).toBe(7);
    expect(report.fallbackCount).toBe(0);
    expect(report.daily.find((day) => day.date === "2026-04-25")?.escalated).toBe(1);
    expect(report.verdict).toBe("not_ready");
  });
});
