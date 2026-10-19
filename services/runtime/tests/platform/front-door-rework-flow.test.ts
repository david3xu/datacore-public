import { describe, expect, test } from "bun:test";

import { FrontDoorReworkFlowService } from "../../src/features/front-door/rework-flow.ts";

describe("FrontDoorReworkFlowService", () => {
  test("returns blocked response when rework is not active", async () => {
    const service = new FrontDoorReworkFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            reworkOf: undefined,
            status: "in_progress",
            taskId: "task-no-rework",
          };
        },
      } as any,
      {
        async handoffOf() {
          return {
            review_handoff: {
              blockers: [],
              latest_review_verdict: null,
              review_for: null,
              rework_of: null,
            },
          };
        },
      } as any,
      {
        async prepareExecutionTransition() {
          throw new Error("prepareExecutionTransition should not be called without active rework");
        },
      } as any,
    );

    const result = await service.resumeReworkFlow({
      source: "claude-desktop",
      taskId: "task-no-rework",
    });

    expect(result).toEqual({
      blocked: true,
      front_door_action: "resume_rework_flow",
      project: "project-a",
      recommended_next_action: null,
      review_handoff: {
        blockers: [],
        latest_review_verdict: null,
        review_for: null,
        rework_of: null,
      },
      rework_active: false,
      rework_ready: false,
      rework_source_task_id: null,
      task_id: "task-no-rework",
      workflow_failure_summary: {
        category: "lifecycle_blocked",
        code: "rework_not_active",
        detail:
          "The task is not currently in an active rework loop. A rework_requested verdict is "
          + "recorded on the review task, not on the task it reviewed, so it does not by itself "
          + "open a rework loop here.",
        next_step:
          "A rework is a NEW task, not a reopened one: create a task with rework_of set to this "
          + "task id (create_task_from_planning_ledger accepts rework_of). A task that has "
          + "reached in_progress, completed, blocked or failed cannot return to the runnable "
          + "lane, so waking or updating this one will not dispatch.",
        owner: "runtime",
        summary: "Blocked by lifecycle state: there is no active rework flow to resume.",
      },
    });
  });

  test("the blocked remediation names rework_of, the mechanism that actually works", async () => {
    // The original wording said only "use helpers that match the lifecycle
    // state". An operator followed it to wake_worker, which is accepted and
    // never claimed, and lost roughly 27 poll cycles before concluding the
    // chain was stuck. The remediation has to name the vehicle.
    const service = new FrontDoorReworkFlowService(
      {
        async getTask() {
          return { project: "project-a", reworkOf: undefined, status: "completed", taskId: "task-done" };
        },
      } as any,
      {
        async handoffOf() {
          return { review_handoff: { blockers: [], latest_review_verdict: null, review_for: null, rework_of: null } };
        },
      } as any,
      { async prepareExecutionTransition() { throw new Error("must not dispatch"); } } as any,
    );

    const result = await service.resumeReworkFlow({ source: "claude-desktop", taskId: "task-done" });
    const failure = (result as any).workflow_failure_summary;
    expect(failure.next_step).toContain("rework_of");
    expect(failure.next_step).toContain("NEW task");
    expect(failure.next_step).not.toContain("Use review or execution helpers that match");
  });

  test("reuses execution transition when rework is active via rework_of linkage", async () => {
    const service = new FrontDoorReworkFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            reworkOf: "review-task-1",
            // Was "blocked", which cannot reach an execution transition in
            // production -- the mock below hid that. A rework task that can
            // genuinely be dispatched sits in the runnable lane.
            status: "rework",
            taskId: "task-rework-active",
          };
        },
      } as any,
      {
        async handoffOf() {
          return {
            review_handoff: {
              blockers: [],
              latest_review_verdict: {
                verdict: "rework_requested",
              },
              review_for: "impl-1",
              rework_of: "review-task-1",
            },
          };
        },
      } as any,
      {
        async prepareExecutionTransition() {
          return {
            blocked: false,
            front_door_action: "prepare_execution_transition",
            recommended_next_action: {
              action: "wake_worker",
              reason: "Task is lifecycle-ready and an eligible worker is available.",
            },
            shape_ready: true,
            workflow_failure_summary: null,
          };
        },
      } as any,
    );

    const result = await service.resumeReworkFlow({
      requestedAssignedTo: "worker-1",
      source: "claude-desktop",
      taskId: "task-rework-active",
    });

    expect(result).toEqual({
      blocked: false,
      execution_transition: {
        blocked: false,
        front_door_action: "prepare_execution_transition",
        recommended_next_action: {
          action: "wake_worker",
          reason: "Task is lifecycle-ready and an eligible worker is available.",
        },
        shape_ready: true,
        workflow_failure_summary: null,
      },
      front_door_action: "resume_rework_flow",
      project: "project-a",
      recommended_next_action: {
        action: "wake_worker",
        reason: "Task is lifecycle-ready and an eligible worker is available.",
      },
      review_handoff: {
        blockers: [],
        latest_review_verdict: {
          verdict: "rework_requested",
        },
        review_for: "impl-1",
        rework_of: "review-task-1",
      },
      rework_active: true,
      rework_ready: true,
      rework_source_task_id: "review-task-1",
      task_id: "task-rework-active",
      workflow_failure_summary: null,
    });
  });

  test("tells a blocked task to fork a rework, not to resolve its blocker", async () => {
    // The behaviour this replaces reported rework_active: true and then handed
    // back resolve_blocker. Clearing the blocker does not help: `blocked` is past
    // the runnable lane, the Coordinator claims only created/assigned/rework, and
    // the execution transition refuses it every time. A caller who followed that
    // advice cleared the blocker and still could not dispatch -- which is exactly
    // what happened to a real task.
    const service = new FrontDoorReworkFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            reworkOf: undefined,
            status: "blocked",
            taskId: "task-rework-blocked",
          };
        },
      } as any,
      {
        async handoffOf() {
          return {
            review_handoff: {
              blockers: [],
              latest_review_verdict: { verdict: "rework_requested" },
              review_for: "impl-1",
              rework_of: null,
            },
          };
        },
      } as any,
      {
        async prepareExecutionTransition() {
          throw new Error("execution transition must not be reached for a past-lane task");
        },
      } as any,
    );

    const result = await service.resumeReworkFlow({
      source: "claude-desktop",
      taskId: "task-rework-blocked",
    }) as any;

    expect(result.blocked).toBe(true);
    expect(result.rework_active).toBe(true);
    expect(result.rework_ready).toBe(false);
    expect(result.workflow_failure_summary.code).toBe("rework_requires_new_task");
    expect(result.workflow_failure_summary.next_step).toContain("rework_of");
    expect(result.workflow_failure_summary.next_step).toContain("NEW task");
    // The old advice must not come back.
    expect(JSON.stringify(result)).not.toContain("resolve_blocker");
    expect(result.recommended_next_action.rework_of).toBe("task-rework-blocked");
  });
});
