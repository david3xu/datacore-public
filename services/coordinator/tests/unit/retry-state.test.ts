import { describe, expect, test } from "bun:test";

import { TaskRetryStateReader } from "../../src/features/dispatch/retry-state.ts";

describe("TaskRetryStateReader", () => {
  test("counts all task-history failures instead of bounded project event scans", async () => {
    const task = {
      events: Array.from({ length: 125 }, (_, index) => ({
        content: "failed",
        context: { task_id: "retry-task" },
        event_id: `failed-${index}`,
        source: "worker",
        status: "created",
        timestamp: `2026-05-07T00:${String(index).padStart(2, "0")}:00.000Z`,
        type: "coordination_failed",
      })),
      project: "project-a",
      task_id: "retry-task",
      updated_at: "2026-05-07T00:00:00.000Z",
    } as any;

    const state = await new TaskRetryStateReader().readTaskRetryState(task);

    expect(state.failureCount).toBe(125);
  });

  test("task updates reset the retry window", async () => {
    const task = {
      events: [
        { context: { task_id: "retry-task" }, timestamp: "2026-05-07T00:00:00.000Z", type: "coordination_failed" },
        { context: { task_id: "retry-task" }, timestamp: "2026-05-07T00:02:00.000Z", type: "coordination_failed" },
      ],
      project: "project-a",
      task_id: "retry-task",
      updated_at: "2026-05-07T00:01:00.000Z",
    } as any;

    const state = await new TaskRetryStateReader().readTaskRetryState(task);

    expect(state.failureCount).toBe(1);
  });
});
