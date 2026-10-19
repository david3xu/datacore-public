import { describe, expect, test } from "bun:test";

import { FrontDoorProjectNextWorkService } from "../../src/features/front-door/project-next-work.ts";

describe("FrontDoorProjectNextWorkService", () => {
  test("prioritizes review-ready, runnable, and close-ready tasks from the visible queue", async () => {
    const service = new FrontDoorProjectNextWorkService(
      {
        async summarizeQueue(input: Record<string, unknown>) {
          expect(input).toEqual({
            project: undefined,
            taskLimit: undefined,
          });
          return {
            blocked_tasks: [
              {
                assigned_to: "worker-3",
                phase: "implementation",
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
          };
        },
      } as any,
    );

    const result = await service.summarizeNextWork({});

    expect(result).toEqual({
      blocked_summary: {
        lifecycle_blocked_count: 1,
        routing_blocked_count: 0,
        total_blocked_count: 1,
      },
      front_door_action: "project_next_work_set",
      project: "project-a",
      recommended_tasks: [
        {
          assigned_to: "reviewer-1",
          phase: "review",
          priority_reason: "review-ready",
          status: "in_progress",
          summary: "Review-ready task",
          task_id: "task-review",
          task_type: "review",
          updated_at: "2026-05-09T18:10:00.000Z",
        },
        {
          assigned_to: "worker-1",
          phase: "implementation",
          priority_reason: "runnable",
          status: "in_progress",
          summary: "Runnable implementation task",
          task_id: "task-run",
          task_type: "feature",
          updated_at: "2026-05-09T18:00:00.000Z",
        },
        {
          assigned_to: "worker-2",
          phase: "close",
          priority_reason: "close-ready",
          status: "in_progress",
          summary: "Close-ready task",
          task_id: "task-close",
          task_type: "close",
          updated_at: "2026-05-09T18:20:00.000Z",
        },
      ],
      total_active_tasks: 4,
      visible_queue: {
        blocked_tasks: [
          {
            assigned_to: "worker-3",
            phase: "implementation",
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
      },
    });
  });
});
