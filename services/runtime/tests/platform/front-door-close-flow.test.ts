import { describe, expect, test } from "bun:test";

import { FrontDoorCloseFlowService } from "../../src/features/front-door/close-flow.ts";

describe("FrontDoorCloseFlowService", () => {
  test("reports missing required evidence before close", async () => {
    const service = new FrontDoorCloseFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            taskId: "task-close-evidence",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: {
              blockers: [
                {
                  category: "missing_required_evidence",
                  reason: "Task cannot close yet because required evidence is still missing.",
                },
              ],
            },
            recommended_next_action: {
              action: "update_task",
              reason: "Add the missing required evidence before close can proceed.",
            },
            workflow_failure_summary: {
              category: "close_blocked",
              code: "missing_required_evidence",
              detail: "Task cannot close yet because required evidence is still missing.",
              next_step: "Add the missing required evidence entries before closing the task.",
              owner: "runtime",
              summary: "Blocked by close requirements: required evidence is still missing.",
            },
          };
        },
      } as any,
    );

    const result = await service.prepareCloseTransition({ taskId: "task-close-evidence" });

    expect(result).toEqual({
      close_ready_reason: "Missing close requirements: required evidence",
      close_transition_state: "blocked",
      front_door_action: "prepare_close_transition",
      missing_close_requirements: ["required evidence"],
      project: "project-a",
      ready_for_close: false,
      recommended_next_action: {
        action: "update_task",
        reason: "Add the missing required evidence before close can proceed.",
      },
      task_id: "task-close-evidence",
      workflow_failure_summary: {
        category: "close_blocked",
        code: "missing_required_evidence",
        detail: "Task cannot close yet because required evidence is still missing.",
        next_step: "Add the missing required evidence entries before closing the task.",
        owner: "runtime",
        summary: "Blocked by close requirements: required evidence is still missing.",
      },
    });
  });

  test("reports missing lesson capture before close", async () => {
    const service = new FrontDoorCloseFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            taskId: "task-close-lesson",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: {
              blockers: [
                {
                  category: "missing_lesson_capture",
                  reason: "Task cannot close yet because no linked lesson event has been captured.",
                },
              ],
            },
            recommended_next_action: {
              action: "capture_lesson",
              reason: "Close-phase work needs a linked lesson before it can complete.",
            },
            workflow_failure_summary: {
              category: "close_blocked",
              code: "missing_lesson_capture",
              detail: "Task cannot close yet because no linked lesson event has been captured.",
              next_step: "Record or link a lesson before closing the task.",
              owner: "runtime",
              summary: "Blocked by close discipline: lesson capture is still missing.",
            },
          };
        },
      } as any,
    );

    const result = await service.prepareCloseTransition({ taskId: "task-close-lesson" });

    expect(result).toEqual({
      close_ready_reason: "Missing close requirements: linked lesson capture",
      close_transition_state: "blocked",
      front_door_action: "prepare_close_transition",
      missing_close_requirements: ["linked lesson capture"],
      project: "project-a",
      ready_for_close: false,
      recommended_next_action: {
        action: "capture_lesson",
        reason: "Close-phase work needs a linked lesson before it can complete.",
      },
      task_id: "task-close-lesson",
      workflow_failure_summary: {
        category: "close_blocked",
        code: "missing_lesson_capture",
        detail: "Task cannot close yet because no linked lesson event has been captured.",
        next_step: "Record or link a lesson before closing the task.",
        owner: "runtime",
        summary: "Blocked by close discipline: lesson capture is still missing.",
      },
    });
  });

  test("reports active rework before close", async () => {
    const service = new FrontDoorCloseFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            taskId: "task-close-rework",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: {
              blockers: [
                {
                  category: "active_rework",
                  reason: "Task is in rework and must be revised before the lifecycle can advance.",
                },
              ],
            },
            recommended_next_action: {
              action: "resolve_blocker",
              reason: "Task is in rework and must be revised before the lifecycle can advance.",
            },
            workflow_failure_summary: {
              category: "lifecycle_blocked",
              code: "active_rework",
              detail: "Task is in rework and must be revised before the lifecycle can advance.",
              next_step: "Finish the rework loop and return the task to review before closing.",
              owner: "runtime",
              summary: "Blocked by active rework: the review loop is not finished yet.",
            },
          };
        },
      } as any,
    );

    const result = await service.prepareCloseTransition({ taskId: "task-close-rework" });

    expect(result).toEqual({
      close_ready_reason: "Missing close requirements: resolved rework state",
      close_transition_state: "blocked",
      front_door_action: "prepare_close_transition",
      missing_close_requirements: ["resolved rework state"],
      project: "project-a",
      ready_for_close: false,
      recommended_next_action: {
        action: "resolve_blocker",
        reason: "Task is in rework and must be revised before the lifecycle can advance.",
      },
      task_id: "task-close-rework",
      workflow_failure_summary: {
        category: "lifecycle_blocked",
        code: "active_rework",
        detail: "Task is in rework and must be revised before the lifecycle can advance.",
        next_step: "Finish the rework loop and return the task to review before closing.",
        owner: "runtime",
        summary: "Blocked by active rework: the review loop is not finished yet.",
      },
    });
  });

  test("reports blocked task resolution before close", async () => {
    const service = new FrontDoorCloseFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            taskId: "task-close-blocked",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: {
              blockers: [
                {
                  category: "task_blocked",
                  reason: "Task is currently marked blocked and will not progress until it is released.",
                },
              ],
            },
            recommended_next_action: {
              action: "resolve_blocker",
              reason: "Task is currently marked blocked and will not progress until it is released.",
            },
            workflow_failure_summary: {
              category: "routing_blocked",
              code: "task_blocked",
              detail: "Task is currently marked blocked and will not progress until it is released.",
              next_step: "Resolve the blocker and release the task before closing it.",
              owner: "runtime",
              summary: "Blocked by task state: the task must be unblocked before close can proceed.",
            },
          };
        },
      } as any,
    );

    const result = await service.prepareCloseTransition({ taskId: "task-close-blocked" });

    expect(result).toEqual({
      close_ready_reason: "Missing close requirements: blocked task resolution",
      close_transition_state: "blocked",
      front_door_action: "prepare_close_transition",
      missing_close_requirements: ["blocked task resolution"],
      project: "project-a",
      ready_for_close: false,
      recommended_next_action: {
        action: "resolve_blocker",
        reason: "Task is currently marked blocked and will not progress until it is released.",
      },
      task_id: "task-close-blocked",
      workflow_failure_summary: {
        category: "routing_blocked",
        code: "task_blocked",
        detail: "Task is currently marked blocked and will not progress until it is released.",
        next_step: "Resolve the blocker and release the task before closing it.",
        owner: "runtime",
        summary: "Blocked by task state: the task must be unblocked before close can proceed.",
      },
    });
  });

  test("reports ready-for-close when Runtime recommends close_task with no failures", async () => {
    const service = new FrontDoorCloseFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            taskId: "task-close-ready",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: {
              blockers: [],
            },
            recommended_next_action: {
              action: "close_task",
              reason: "Close-phase requirements are satisfied and the task can be completed.",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
    );

    const result = await service.prepareCloseTransition({ taskId: "task-close-ready" });

    expect(result).toEqual({
      close_ready_reason: "Close-phase requirements are satisfied and the task can be completed.",
      close_transition_state: "ready",
      front_door_action: "prepare_close_transition",
      missing_close_requirements: [],
      project: "project-a",
      ready_for_close: true,
      recommended_next_action: {
        action: "close_task",
        reason: "Close-phase requirements are satisfied and the task can be completed.",
      },
      task_id: "task-close-ready",
      workflow_failure_summary: null,
    });
  });

  test("reports completed tasks as terminal instead of recommending another action", async () => {
    const service = new FrontDoorCloseFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            status: "completed",
            taskId: "task-already-complete",
          };
        },
      } as any,
      {
        async nextActionOf() {
          throw new Error("nextActionOf should not be called for completed tasks");
        },
      } as any,
    );

    const result = await service.prepareCloseTransition({ taskId: "task-already-complete" });

    expect(result).toEqual({
      close_ready_reason: "Task is already completed.",
      close_transition_state: "completed",
      front_door_action: "prepare_close_transition",
      missing_close_requirements: [],
      project: "project-a",
      ready_for_close: false,
      recommended_next_action: null,
      task_id: "task-already-complete",
      workflow_failure_summary: null,
    });
  });

  test("allows completed implementation with approved linked review to continue to close", async () => {
    const service = new FrontDoorCloseFlowService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            status: "completed",
            taskId: "task-reviewed-implementation",
          };
        },
        async listTasks() {
          return {
            count: 1,
            project: "project-a",
            statusFilter: "all",
            tasks: [
              {
                latestReviewVerdict: {
                  content: "Approved.",
                  evidence: ["review_note"],
                  eventId: "evt-review",
                  source: "reviewer-1",
                  timestamp: "2026-05-12T11:00:00.000Z",
                  verdict: "approved",
                },
                phase: "review",
                project: "project-a",
                reviewFor: "task-reviewed-implementation",
                status: "completed",
                summary: "Review task-reviewed-implementation",
                taskId: "task-reviewed-implementation-review",
                updatedAt: "2026-05-12T11:00:00.000Z",
              },
            ],
            totalTasks: 1,
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: {
              blockers: [],
            },
            recommended_next_action: {
              action: "close_task",
              reason: "Linked review task task-reviewed-implementation-review recorded an approved verdict. Close handoff can proceed.",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
    );

    const result = await service.prepareCloseTransition({
      taskId: "task-reviewed-implementation",
    });

    expect(result).toEqual({
      close_ready_reason: "Close-phase requirements are satisfied and the task can be completed.",
      close_transition_state: "ready",
      front_door_action: "prepare_close_transition",
      missing_close_requirements: [],
      project: "project-a",
      ready_for_close: true,
      recommended_next_action: {
        action: "close_task",
        reason: "Linked review task task-reviewed-implementation-review recorded an approved verdict. Close handoff can proceed.",
      },
      task_id: "task-reviewed-implementation",
      workflow_failure_summary: null,
    });
  });
});
