import { describe, expect, test } from "bun:test";

import { handleListPlanningLedgers } from "../../src/features/planning-ledgers/handlers.ts";

describe("planning ledger HTTP handlers", () => {
  test("passes linked_task_id filtering to the planning ledger service", async () => {
    let captured: Record<string, unknown> | undefined;
    const response = await handleListPlanningLedgers(
      new Request("http://runtime.test/api/v1/planning-ledgers?project=project-a&linked_task_id=task-1"),
      {
        async listPlanningLedgers(input: Record<string, unknown>) {
          captured = input;
          return { count: 0, ledgers: [], project: "project-a" };
        },
      } as any,
    );

    expect(response.status).toBe(200);
    expect(captured).toMatchObject({ project: "project-a", linkedTaskId: "task-1" });
  });
});
