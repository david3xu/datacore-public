import { describe, expect, test } from "bun:test";

import { FrontDoorActionHelpersService } from "../../src/features/front-door/action-helpers.ts";

describe("FrontDoorActionHelpersService", () => {
  test("explainTaskBlockers returns the task-scoped failure summary from next-action readback", async () => {
    const service = new FrontDoorActionHelpersService(
      {
        async nextActionOf() {
          return {
            front_door_action: "front_door_next_action_of",
            recommended_next_action: {
              action: "resolve_blocker",
              reason: "Record the required design/decision readiness before implementation continues.",
            },
            recommended_next_actor: {
              kind: "front_door",
            },
            task_id: "task-1",
            workflow_failure_summary: {
              category: "lifecycle_blocked",
              code: "missing_decision_readiness",
              detail: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
              next_step: "Record or link the required design/decision readiness before implementation continues.",
              owner: "runtime",
              summary: "Blocked by lifecycle readiness: design or decision linkage is still missing.",
            },
          };
        },
      } as any,
      {} as any,
    );

    const result = await service.explainTaskBlockers({ taskId: "task-1" });

    expect(result).toEqual({
      front_door_action: "explain_task_blockers",
      recommended_next_action: {
        action: "resolve_blocker",
        reason: "Record the required design/decision readiness before implementation continues.",
      },
      recommended_next_actor: {
        kind: "front_door",
      },
      task_id: "task-1",
      workflow_failure_summary: {
        category: "lifecycle_blocked",
        code: "missing_decision_readiness",
        detail: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
        next_step: "Record or link the required design/decision readiness before implementation continues.",
        owner: "runtime",
        summary: "Blocked by lifecycle readiness: design or decision linkage is still missing.",
      },
    });
  });

  test("continueTask returns a blocked response when the next action is not wake_worker", async () => {
    const service = new FrontDoorActionHelpersService(
      {
        async nextActionOf() {
          return {
            front_door_action: "front_door_next_action_of",
            recommended_next_action: {
              action: "resolve_blocker",
              reason: "Resolve the lifecycle blocker before waking a worker.",
            },
            task_id: "task-2",
            workflow_failure_summary: {
              category: "lifecycle_blocked",
              code: "task_blocked",
              detail: "Task is blocked.",
              next_step: "Resolve the blocker.",
              owner: "runtime",
              summary: "Blocked by task lifecycle state: the task itself is marked blocked.",
            },
          };
        },
      } as any,
      {
        async wakeWorker() {
          throw new Error("wakeWorker should not be called when the task is blocked");
        },
      } as any,
    );

    const result = await service.continueTask({
      source: "claude-desktop",
      taskId: "task-2",
    });

    expect(result).toEqual({
      blocked: true,
      front_door_action: "continue_task",
      reason: "Resolve the lifecycle blocker before waking a worker.",
      task_id: "task-2",
      workflow_failure_summary: {
        category: "lifecycle_blocked",
        code: "task_blocked",
        detail: "Task is blocked.",
        next_step: "Resolve the blocker.",
        owner: "runtime",
        summary: "Blocked by task lifecycle state: the task itself is marked blocked.",
      },
    });
  });

  test("continueTask delegates to wakeWorker when next-action recommends wake_worker", async () => {
    const service = new FrontDoorActionHelpersService(
      {
        async nextActionOf() {
          return {
            front_door_action: "front_door_next_action_of",
            recommended_next_action: {
              action: "wake_worker",
              reason: "Task is lifecycle-ready and an eligible worker is available.",
            },
            task_id: "task-3",
            workflow_failure_summary: null,
          };
        },
      } as any,
      {
        async wakeWorker(input: Record<string, unknown>) {
          return {
            front_door_action: "wake_worker",
            echoed_task_id: input.taskId,
          };
        },
      } as any,
    );

    const result = await service.continueTask({
      content: "continue this work",
      source: "claude-desktop",
      taskId: "task-3",
    });

    expect(result).toEqual({
      blocked: false,
      front_door_action: "continue_task",
      next_action_snapshot: {
        front_door_action: "front_door_next_action_of",
        recommended_next_action: {
          action: "wake_worker",
          reason: "Task is lifecycle-ready and an eligible worker is available.",
        },
        task_id: "task-3",
        workflow_failure_summary: null,
      },
      task_id: "task-3",
      wake_result: {
        echoed_task_id: "task-3",
        front_door_action: "wake_worker",
      },
      workflow_failure_summary: null,
    });
  });
});
