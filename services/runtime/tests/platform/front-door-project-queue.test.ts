import { describe, expect, test } from "bun:test";

import { FrontDoorProjectQueueService } from "../../src/features/front-door/project-queue.ts";

describe("FrontDoorProjectQueueService", () => {
  test("groups active tasks into runnable, blocked, review-ready, and close-ready buckets", async () => {
    const service = new FrontDoorProjectQueueService(
      {
        async listTasks(input: Record<string, unknown>) {
          expect(input).toEqual({
            limit: 100,
            project: undefined,
            status: "active",
          });
          return {
            count: 4,
            project: "project-a",
            tasks: [
              {
                assignedTo: "worker-1",
                phase: "implementation",
                project: "project-a",
                status: "in_progress",
                summary: "Runnable implementation task",
                taskId: "task-run",
                taskType: "feature",
                updatedAt: "2026-05-09T18:00:00.000Z",
              },
              {
                assignedTo: "reviewer-1",
                phase: "review",
                project: "project-a",
                status: "in_progress",
                summary: "Review-ready task",
                taskId: "task-review",
                taskType: "review",
                updatedAt: "2026-05-09T18:10:00.000Z",
              },
              {
                assignedTo: "worker-2",
                phase: "close",
                project: "project-a",
                status: "in_progress",
                summary: "Close-ready task",
                taskId: "task-close",
                taskType: "close",
                updatedAt: "2026-05-09T18:20:00.000Z",
              },
              {
                assignedTo: "worker-3",
                phase: "implementation",
                project: "project-a",
                status: "blocked",
                summary: "Blocked task",
                taskId: "task-blocked",
                taskType: "feature",
                updatedAt: "2026-05-09T18:30:00.000Z",
              },
            ],
          };
        },
      } as any,
      {
        async nextActionOf(input: Record<string, unknown>) {
          switch (input.taskId) {
            case "task-run":
              return {
                recommended_next_action: {
                  action: "wake_worker",
                  reason: "Task is lifecycle-ready and an eligible worker is available.",
                },
                workflow_failure_summary: null,
              };
            case "task-review":
              return {
                recommended_next_action: {
                  action: "record_review_verdict",
                  reason: "Review-phase work should end with an explicit review verdict.",
                },
                workflow_failure_summary: null,
              };
            case "task-close":
              return {
                recommended_next_action: {
                  action: "close_task",
                  reason: "Close-phase requirements are satisfied and the task can be completed.",
                },
                workflow_failure_summary: null,
              };
            case "task-blocked":
              return {
                recommended_next_action: {
                  action: "resolve_blocker",
                  reason: "Task is currently marked blocked and will not progress until it is released.",
                },
                workflow_failure_summary: {
                  category: "routing_blocked",
                  code: "task_blocked",
                  detail: "Task is currently marked blocked and will not progress until it is released.",
                  next_step: "Resolve the blocker and release the task before continuing.",
                  owner: "runtime",
                  summary: "Blocked by task state: the task must be unblocked before work can continue.",
                },
              };
            default:
              throw new Error(`Unexpected task ${String(input.taskId)}`);
          }
        },
      } as any,
      {
        async explain(input: Record<string, unknown>) {
          if (input.taskId === "task-blocked") {
            return {
              dispatch_rationale_code: "route_not_found",
              dispatch_rationale_detail: "No executor profile matched task task-blocked.",
              dispatch_rationale_target_agent: "worker-3",
              dispatch_rationale_task_phase: "implementation",
              dispatch_rationale_task_type: "feature",
              source_event_type: "coordination_escalated",
              timestamp: "2026-05-09T18:31:00.000Z",
            };
          }
          return null;
        },
      } as any,
    );

    const result = await service.summarizeQueue({});

    expect(result).toEqual({
      blocked_tasks: [
        {
          assigned_to: "worker-3",
          phase: "implementation",
          status: "blocked",
          summary: "Blocked task",
          task_id: "task-blocked",
          task_type: "feature",
          updated_at: "2026-05-09T18:30:00.000Z",
          route_explanation: {
            dispatch_rationale_code: "route_not_found",
            dispatch_rationale_detail: "No executor profile matched task task-blocked.",
            dispatch_rationale_target_agent: "worker-3",
            dispatch_rationale_task_phase: "implementation",
            dispatch_rationale_task_type: "feature",
            source_event_type: "coordination_escalated",
            timestamp: "2026-05-09T18:31:00.000Z",
          },
          workflow_failure_summary: {
            category: "routing_blocked",
            code: "task_blocked",
            detail: "Task is currently marked blocked and will not progress until it is released.",
            next_step: "Resolve the blocker and release the task before continuing.",
            owner: "runtime",
            summary: "Blocked by task state: the task must be unblocked before work can continue.",
          },
        },
      ],
      close_ready_tasks: [
        {
          assigned_to: "worker-2",
          phase: "close",
          status: "in_progress",
          summary: "Close-ready task",
          task_id: "task-close",
          task_type: "close",
          updated_at: "2026-05-09T18:20:00.000Z",
        },
      ],
      front_door_action: "project_workflow_queue",
      lifecycle_blocked_tasks: [
        {
          assigned_to: "worker-3",
          phase: "implementation",
          route_explanation: {
            dispatch_rationale_code: "route_not_found",
            dispatch_rationale_detail: "No executor profile matched task task-blocked.",
            dispatch_rationale_target_agent: "worker-3",
            dispatch_rationale_task_phase: "implementation",
            dispatch_rationale_task_type: "feature",
            source_event_type: "coordination_escalated",
            timestamp: "2026-05-09T18:31:00.000Z",
          },
          status: "blocked",
          summary: "Blocked task",
          task_id: "task-blocked",
          task_type: "feature",
          updated_at: "2026-05-09T18:30:00.000Z",
          workflow_failure_summary: {
            category: "routing_blocked",
            code: "task_blocked",
            detail: "Task is currently marked blocked and will not progress until it is released.",
            next_step: "Resolve the blocker and release the task before continuing.",
            owner: "runtime",
            summary: "Blocked by task state: the task must be unblocked before work can continue.",
          },
        },
      ],
      project: "project-a",
      review_ready_tasks: [
        {
          assigned_to: "reviewer-1",
          phase: "review",
          status: "in_progress",
          summary: "Review-ready task",
          task_id: "task-review",
          task_type: "review",
          updated_at: "2026-05-09T18:10:00.000Z",
        },
      ],
      review_pending_impl_tasks: [],
      routing_blocked_tasks: [],
      runnable_tasks: [
        {
          assigned_to: "worker-1",
          phase: "implementation",
          status: "in_progress",
          summary: "Runnable implementation task",
          task_id: "task-run",
          task_type: "feature",
          updated_at: "2026-05-09T18:00:00.000Z",
        },
      ],
      total_active_tasks: 4,
    });
  });

  describe("review-ready gating on impl-task evidence (workflow-reliability Step 3)", () => {
    // Shared next-action stub: every review task recommends
    // record_review_verdict. The gate sits in the queue projection.
    function recordVerdictNextAction() {
      return {
        async nextActionOf() {
          return {
            recommended_next_action: {
              action: "record_review_verdict",
              reason: "Review-phase work should end with an explicit review verdict.",
            },
            workflow_failure_summary: null,
          };
        },
      } as unknown as Parameters<typeof FrontDoorProjectQueueService>[0] extends unknown
        ? ConstructorParameters<typeof FrontDoorProjectQueueService>[1]
        : never;
    }

    const noRouteExplanations = {
      async explain() {
        return null;
      },
    } as unknown as ConstructorParameters<typeof FrontDoorProjectQueueService>[2];

    function reviewTask(reviewFor: string | undefined) {
      return {
        assignedTo: "reviewer-1",
        phase: "review",
        project: "project-a",
        status: "in_progress",
        summary: "Pre-created review task",
        taskId: "task-review",
        taskType: "review",
        updatedAt: "2026-05-09T18:10:00.000Z",
        ...(reviewFor ? { reviewFor } : {}),
      };
    }

    function tasksServiceWith(implTask: Record<string, unknown> | "throw" | undefined) {
      return {
        async listTasks() {
          return {
            count: 1,
            project: "project-a",
            tasks: [reviewTask("task-impl")],
          };
        },
        async getTask(taskId: string) {
          if (implTask === "throw" || implTask === undefined) {
            throw new Error(`Task ${taskId} not found`);
          }
          return implTask;
        },
      } as unknown as ConstructorParameters<typeof FrontDoorProjectQueueService>[0];
    }

    test("gates review-ready when impl task is missing", async () => {
      const service = new FrontDoorProjectQueueService(
        tasksServiceWith("throw"),
        recordVerdictNextAction(),
        noRouteExplanations,
      );

      const result = await service.summarizeQueue({});

      expect(result.review_ready_tasks).toEqual([]);
      expect(result.review_pending_impl_tasks).toEqual([
        {
          assigned_to: "reviewer-1",
          pending_reason: "impl_task_missing",
          phase: "review",
          review_for: "task-impl",
          status: "in_progress",
          summary: "Pre-created review task",
          task_id: "task-review",
          task_type: "review",
          updated_at: "2026-05-09T18:10:00.000Z",
        },
      ]);
    });

    test("gates review-ready when impl task is not yet completed", async () => {
      const implTask = {
        evidence: [],
        project: "project-a",
        requiredEvidence: ["evidence_event"],
        status: "in_progress",
        summary: "Implementation in flight",
        taskId: "task-impl",
      };
      const service = new FrontDoorProjectQueueService(
        tasksServiceWith(implTask),
        recordVerdictNextAction(),
        noRouteExplanations,
      );

      const result = await service.summarizeQueue({});

      expect(result.review_ready_tasks).toEqual([]);
      const pending = (result.review_pending_impl_tasks as readonly Record<string, unknown>[])[0];
      expect(pending?.pending_reason).toBe("impl_task_incomplete");
      expect(pending?.impl_task).toEqual({
        evidence_missing: ["evidence_event"],
        evidence_present: [],
        required_evidence: ["evidence_event"],
        status: "in_progress",
        task_id: "task-impl",
      });
    });

    test("gates review-ready when impl task is completed but evidence is incomplete", async () => {
      const implTask = {
        evidence: ["lesson"],
        project: "project-a",
        requiredEvidence: ["evidence_event", "lesson"],
        status: "completed",
        summary: "Implementation closed too early",
        taskId: "task-impl",
      };
      const service = new FrontDoorProjectQueueService(
        tasksServiceWith(implTask),
        recordVerdictNextAction(),
        noRouteExplanations,
      );

      const result = await service.summarizeQueue({});

      expect(result.review_ready_tasks).toEqual([]);
      const pending = (result.review_pending_impl_tasks as readonly Record<string, unknown>[])[0];
      expect(pending?.pending_reason).toBe("impl_evidence_missing");
      expect((pending?.impl_task as Record<string, unknown>).evidence_missing).toEqual([
        "evidence_event",
      ]);
    });

    test("passes review-ready through when impl task is completed and evidence is satisfied", async () => {
      const implTask = {
        evidence: ["evidence_event", "lesson"],
        project: "project-a",
        requiredEvidence: ["evidence_event", "lesson"],
        status: "completed",
        summary: "Implementation truly done",
        taskId: "task-impl",
      };
      const service = new FrontDoorProjectQueueService(
        tasksServiceWith(implTask),
        recordVerdictNextAction(),
        noRouteExplanations,
      );

      const result = await service.summarizeQueue({});

      expect(result.review_pending_impl_tasks).toEqual([]);
      expect(result.review_ready_tasks).toHaveLength(1);
      expect((result.review_ready_tasks as readonly Record<string, unknown>[])[0]?.task_id).toBe(
        "task-review",
      );
    });

    test("preserves review-ready for tasks without an explicit reviewFor link", async () => {
      // Backwards-compat: legacy review tasks (or impl tasks recommending
      // `send_to_review`) have no `reviewFor` reference. The queue should
      // not gate them — the next-action service has already vetted them.
      const service = new FrontDoorProjectQueueService(
        {
          async listTasks() {
            return {
              count: 1,
              project: "project-a",
              tasks: [reviewTask(undefined)],
            };
          },
          async getTask() {
            throw new Error("getTask should not be called when reviewFor is unset");
          },
        } as unknown as ConstructorParameters<typeof FrontDoorProjectQueueService>[0],
        recordVerdictNextAction(),
        noRouteExplanations,
      );

      const result = await service.summarizeQueue({});

      expect(result.review_pending_impl_tasks).toEqual([]);
      expect(result.review_ready_tasks).toHaveLength(1);
    });

    test("reuses one impl-task fetch when multiple reviews reference the same impl", async () => {
      let getTaskCalls = 0;
      const implTask = {
        evidence: [],
        project: "project-a",
        requiredEvidence: ["evidence_event"],
        status: "in_progress",
        summary: "Shared impl",
        taskId: "task-impl",
      };
      const service = new FrontDoorProjectQueueService(
        {
          async listTasks() {
            return {
              count: 2,
              project: "project-a",
              tasks: [
                { ...reviewTask("task-impl"), taskId: "task-review-a" },
                { ...reviewTask("task-impl"), taskId: "task-review-b" },
              ],
            };
          },
          async getTask() {
            getTaskCalls += 1;
            return implTask;
          },
        } as unknown as ConstructorParameters<typeof FrontDoorProjectQueueService>[0],
        recordVerdictNextAction(),
        noRouteExplanations,
      );

      const result = await service.summarizeQueue({});

      expect(getTaskCalls).toBe(1);
      expect(result.review_pending_impl_tasks).toHaveLength(2);
    });
  });
});
