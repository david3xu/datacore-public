import { describe, expect, test } from "bun:test";

import { FrontDoorExecutionFlowService } from "../../src/features/front-door/execution-flow.ts";

describe("FrontDoorExecutionFlowService", () => {
  test("returns blocked response when shape is not ready", async () => {
    const service = new FrontDoorExecutionFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            taskId: "task-exec-blocked",
          };
        },
      } as any,
      {
        async shapeTaskForExecution() {
          return {
            front_door_action: "shape_task_for_execution",
            missing_readiness_requirements: ["decision_ref or linked design/decision task"],
            phase: "implementation",
            project: "project-a",
            recommended_next_action: {
              action: "resolve_blocker",
              reason: "Record or link the required decision/design readiness before implementation can proceed.",
            },
            shape_ready: false,
            suggested_context_additions: ["decision_ref", "depends_on"],
            summary: "Blocked execution",
            task_id: "task-exec-blocked",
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
      {
        async continueTask() {
          throw new Error("continueTask should not be called when shape is blocked");
        },
      } as any,
    );

    const result = await service.prepareExecutionTransition({
      source: "claude-desktop",
      taskId: "task-exec-blocked",
    });

    expect(result).toEqual({
      blocked: true,
      front_door_action: "prepare_execution_transition",
      project: "project-a",
      recommended_next_action: {
        action: "resolve_blocker",
        reason: "Record or link the required decision/design readiness before implementation can proceed.",
      },
      shape_ready: false,
      shape_snapshot: {
        front_door_action: "shape_task_for_execution",
        missing_readiness_requirements: ["decision_ref or linked design/decision task"],
        phase: "implementation",
        project: "project-a",
        recommended_next_action: {
          action: "resolve_blocker",
          reason: "Record or link the required decision/design readiness before implementation can proceed.",
        },
        shape_ready: false,
        suggested_context_additions: ["decision_ref", "depends_on"],
        summary: "Blocked execution",
        task_id: "task-exec-blocked",
        workflow_failure_summary: {
          category: "lifecycle_blocked",
          code: "missing_decision_readiness",
          detail: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
          next_step: "Record or link the required design/decision readiness before implementation continues.",
          owner: "runtime",
          summary: "Blocked by lifecycle readiness: design or decision linkage is still missing.",
        },
      },
      task_id: "task-exec-blocked",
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

  test("continues execution when shape is ready and next step is wake_worker", async () => {
    const continueCalls: Array<Record<string, unknown>> = [];
    const service = new FrontDoorExecutionFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            taskId: "task-exec-ready",
          };
        },
      } as any,
      {
        async shapeTaskForExecution() {
          return {
            front_door_action: "shape_task_for_execution",
            missing_readiness_requirements: [],
            phase: "implementation",
            project: "project-a",
            recommended_next_action: {
              action: "wake_worker",
              reason: "Task is lifecycle-ready and an eligible worker is available.",
            },
            shape_ready: true,
            suggested_context_additions: [],
            summary: "Ready execution",
            task_id: "task-exec-ready",
            workflow_failure_summary: null,
          };
        },
      } as any,
      {
        async continueTask(input: Record<string, unknown>) {
          continueCalls.push(input);
          return {
            blocked: false,
            front_door_action: "continue_task",
            task_id: "task-exec-ready",
            workflow_failure_summary: null,
          };
        },
      } as any,
    );

    const result = await service.prepareExecutionTransition({
      content: "continue execution",
      requestedAssignedTo: "worker-1",
      source: "claude-desktop",
      taskId: "task-exec-ready",
    });

    expect(continueCalls).toEqual([
      {
        content: "continue execution",
        project: undefined,
        requestedAssignedTo: "worker-1",
        source: "claude-desktop",
        taskId: "task-exec-ready",
      },
    ]);

    expect(result).toEqual({
      blocked: false,
      continue_result: {
        blocked: false,
        front_door_action: "continue_task",
        task_id: "task-exec-ready",
        workflow_failure_summary: null,
      },
      front_door_action: "prepare_execution_transition",
      project: "project-a",
      recommended_next_action: {
        action: "wake_worker",
        reason: "Task is lifecycle-ready and an eligible worker is available.",
      },
      shape_ready: true,
      shape_snapshot: {
        front_door_action: "shape_task_for_execution",
        missing_readiness_requirements: [],
        phase: "implementation",
        project: "project-a",
        recommended_next_action: {
          action: "wake_worker",
          reason: "Task is lifecycle-ready and an eligible worker is available.",
        },
        shape_ready: true,
        suggested_context_additions: [],
        summary: "Ready execution",
        task_id: "task-exec-ready",
        workflow_failure_summary: null,
      },
      task_id: "task-exec-ready",
      workflow_failure_summary: null,
    });
  });
});
