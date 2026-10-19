import { describe, expect, test } from "bun:test";

import { FrontDoorActionsService } from "../../src/features/front-door/actions.ts";

describe("FrontDoorActionsService.sendToReview", () => {
  test("rejects review handoff while the implementation task is blocked", async () => {
    const calls: string[] = [];
    const service = new FrontDoorActionsService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "operator-selected-project",
            status: "blocked",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-blocked",
          };
        },
        async getTaskTeamState() {
          return {
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [
                {
                  category: "task_blocked",
                  reason: "Task is blocked and needs operator resolution before lifecycle work can continue.",
                },
              ],
              ready: false,
              summary: "Task is blocked and needs operator resolution before lifecycle work can continue.",
            },
            phase: "implementation",
            project: "operator-selected-project",
            status: "blocked",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-blocked",
            wakeReadiness: {
              reason: "Task is blocked and needs operator resolution before lifecycle work can continue.",
              state: "no_eligible_worker",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
        async requestTaskAction() {
          calls.push("requestTaskAction");
          throw new Error("requestTaskAction should not run when review handoff is blocked");
        },
        async listTasks() {
          calls.push("listTasks");
          throw new Error("listTasks should not run when review handoff is blocked");
        },
        async startTask() {
          calls.push("startTask");
          throw new Error("startTask should not run when review handoff is blocked");
        },
      } as any,
      {} as any,
      {
        projectionReaderConfig: { maxAgeSeconds: 60, path: undefined },
        workerLauncherPreflightGateProjects: [],
      },
    );

    await expect(
      service.sendToReview({
        requestedReviewer: "codex-review@gpt-6.1-sol",
        source: "codex-review@gpt-6.1-sol",
        taskId: "lifecycle-impl-blocked",
      }),
    ).rejects.toThrow("Task is not ready for review handoff.");
    expect(calls).toEqual([]);
  });

  test("records the handoff and creates a review-phase task when none exists", async () => {
    const startTaskCalls: Array<Record<string, unknown>> = [];
    const service = new FrontDoorActionsService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "operator-selected-project",
            status: "completed",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-smoke",
            taskType: "implementation",
          };
        },
        async requestTaskAction() {
          return {
            acceptedAction: "review",
            currentAssignedTo: "codex-worker@gpt-6-luna",
            currentStatus: "completed",
            event: {
              content: "Requested lifecycle action: review",
              eventId: "action-event",
              project: "operator-selected-project",
              source: "codex-review@gpt-6.1-sol",
              timestamp: "2026-05-12T10:00:00.000Z",
              type: "task_action_request",
            },
            requestedAssignedTo: "codex-review@gpt-6.1-sol",
            taskId: "lifecycle-impl-smoke",
          };
        },
        async listTasks() {
          return {
            count: 1,
            project: "operator-selected-project",
            statusFilter: "all",
            tasks: [
              {
                phase: "implementation",
                project: "operator-selected-project",
                reviewFor: undefined,
                status: "completed",
                summary: "Write the smoke note",
                taskId: "lifecycle-impl-smoke",
              },
            ],
            totalTasks: 1,
          };
        },
        async startTask(input: Record<string, unknown>) {
          startTaskCalls.push(input);
          return {
            content: input.summary,
            context: input.context,
            eventId: "review-task-event",
            project: input.project,
            source: input.source,
            timestamp: "2026-05-12T10:00:01.000Z",
            type: "task_start",
          };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex-worker@gpt-6-luna",
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [],
              ready: true,
              summary: "Implementation can proceed from the current Runtime state.",
            },
            phase: "implementation",
            project: "operator-selected-project",
            status: "completed",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-smoke",
            wakeReadiness: {
              reason: "No registered workers advertise support for phase \"implementation\".",
              state: "no_eligible_worker",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      {
        projectionReaderConfig: { maxAgeSeconds: 60, path: undefined },
        workerLauncherPreflightGateProjects: [],
      },
    );

    const result = await service.sendToReview({
      requestedReviewer: "codex-review@gpt-6.1-sol",
      source: "codex-review@gpt-6.1-sol",
      taskId: "lifecycle-impl-smoke",
    });

    expect(startTaskCalls).toEqual([
      {
        assignedTo: "codex-review@gpt-6.1-sol",
        context: {
          depends_on: ["lifecycle-impl-smoke"],
          phase: "review",
          review_for: "lifecycle-impl-smoke",
        },
        project: "operator-selected-project",
        source: "codex-review@gpt-6.1-sol",
        status: "assigned",
        summary: "Review lifecycle-impl-smoke: Write the smoke note",
        taskId: "lifecycle-review-smoke",
        taskType: "implementation",
      },
    ]);
    expect(result.review_task_created).toBe(true);
    expect(result.review_task_id).toBe("lifecycle-review-smoke");
    expect(result.review_task_event).toEqual({
      event_id: "review-task-event",
      project: "operator-selected-project",
      source: "codex-review@gpt-6.1-sol",
      timestamp: "2026-05-12T10:00:01.000Z",
      type: "task_start",
    });
  });

  test("uses implementation reviewer_hint when send_to_review omits requested_reviewer", async () => {
    const requestTaskActionCalls: Array<Record<string, unknown>> = [];
    const startTaskCalls: Array<Record<string, unknown>> = [];
    const service = new FrontDoorActionsService(
      {
        async getTask() {
          return {
            createdAt: "2026-05-12T09:59:00.000Z",
            dependsOn: [],
            evidence: [],
            eventCount: 1,
            events: [
              {
                content: "Write the smoke note",
                context: {
                  phase: "implementation",
                  reviewer_hint: "codex-review@gpt-6.1-sol",
                  status: "completed",
                  summary: "Write the smoke note",
                  task_id: "lifecycle-impl-smoke",
                },
                eventId: "impl-event",
                source: "codex-worker@gpt-6-luna",
                status: "completed",
                timestamp: "2026-05-12T09:59:00.000Z",
                type: "task_complete",
              },
            ],
            phase: "implementation",
            project: "operator-selected-project",
            requiredEvidence: [],
            status: "completed",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-smoke",
            taskType: "implementation",
            updatedAt: "2026-05-12T09:59:00.000Z",
          };
        },
        async requestTaskAction(input: Record<string, unknown>) {
          requestTaskActionCalls.push(input);
          return {
            acceptedAction: "review",
            currentStatus: "completed",
            event: {
              content: "Requested lifecycle action: review",
              eventId: "action-event",
              project: "operator-selected-project",
              source: "codex-worker@gpt-6-luna",
              timestamp: "2026-05-12T10:00:00.000Z",
              type: "task_action_request",
            },
            requestedAssignedTo: input.requestedAssignedTo,
            taskId: "lifecycle-impl-smoke",
          };
        },
        async listTasks() {
          return {
            count: 1,
            project: "operator-selected-project",
            statusFilter: "all",
            tasks: [
              {
                phase: "implementation",
                project: "operator-selected-project",
                reviewFor: undefined,
                status: "completed",
                summary: "Write the smoke note",
                taskId: "lifecycle-impl-smoke",
              },
            ],
            totalTasks: 1,
          };
        },
        async startTask(input: Record<string, unknown>) {
          startTaskCalls.push(input);
          return {
            content: input.summary,
            context: input.context,
            eventId: "review-task-event",
            project: input.project,
            source: input.source,
            timestamp: "2026-05-12T10:00:01.000Z",
            type: "task_start",
          };
        },
        async getTaskTeamState() {
          return {
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [],
              ready: true,
              summary: "Implementation can proceed from the current Runtime state.",
            },
            phase: "implementation",
            project: "operator-selected-project",
            status: "completed",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-smoke",
            wakeReadiness: {
              reason: "No registered workers advertise support for phase \"implementation\".",
              state: "no_eligible_worker",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      {
        projectionReaderConfig: { maxAgeSeconds: 60, path: undefined },
        workerLauncherPreflightGateProjects: [],
      },
    );

    const result = await service.sendToReview({
      source: "codex-worker@gpt-6-luna",
      taskId: "lifecycle-impl-smoke",
    });

    expect(requestTaskActionCalls[0]!.requestedAssignedTo).toBe("codex-review@gpt-6.1-sol");
    expect(startTaskCalls[0]!.assignedTo).toBe("codex-review@gpt-6.1-sol");
    expect(startTaskCalls[0]!.status).toBe("assigned");
    expect(result.review_task_created).toBe(true);
  });

  test("reuses an active review task instead of creating a duplicate", async () => {
    const startTaskCalls: Array<Record<string, unknown>> = [];
    const service = new FrontDoorActionsService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "operator-selected-project",
            status: "completed",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-smoke",
          };
        },
        async requestTaskAction() {
          return {
            acceptedAction: "review",
            currentStatus: "completed",
            event: {
              content: "Requested lifecycle action: review",
              eventId: "action-event",
              project: "operator-selected-project",
              source: "codex-review@gpt-6.1-sol",
              timestamp: "2026-05-12T10:00:00.000Z",
              type: "task_action_request",
            },
            requestedAssignedTo: "codex-review@gpt-6.1-sol",
            taskId: "lifecycle-impl-smoke",
          };
        },
        async listTasks() {
          return {
            count: 2,
            project: "operator-selected-project",
            statusFilter: "all",
            tasks: [
              {
                assignedTo: "codex-review@gpt-6.1-sol",
                phase: "review",
                project: "operator-selected-project",
                reviewFor: "lifecycle-impl-smoke",
                status: "assigned",
                summary: "Review lifecycle-impl-smoke: Write the smoke note",
                taskId: "lifecycle-review-smoke",
              },
            ],
            totalTasks: 2,
          };
        },
        async startTask(input: Record<string, unknown>) {
          startTaskCalls.push(input);
          throw new Error("startTask should not be called when an active review task exists");
        },
        async getTaskTeamState() {
          return {
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [],
              ready: true,
              summary: "Implementation can proceed from the current Runtime state.",
            },
            phase: "implementation",
            project: "operator-selected-project",
            status: "completed",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-smoke",
            wakeReadiness: {
              reason: "No registered workers advertise support for phase \"implementation\".",
              state: "no_eligible_worker",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      {
        projectionReaderConfig: { maxAgeSeconds: 60, path: undefined },
        workerLauncherPreflightGateProjects: [],
      },
    );

    const result = await service.sendToReview({
      requestedReviewer: "codex-review@gpt-6.1-sol",
      source: "codex-review@gpt-6.1-sol",
      taskId: "lifecycle-impl-smoke",
    });

    expect(startTaskCalls).toEqual([]);
    expect(result.review_task_created).toBe(false);
    expect(result.review_task_id).toBe("lifecycle-review-smoke");
    expect(result.review_task_event).toBeUndefined();
  });

  test("assigns an existing unassigned review task from implementation reviewer_hint", async () => {
    const updateTaskCalls: Array<Record<string, unknown>> = [];
    const service = new FrontDoorActionsService(
      {
        async getTask() {
          return {
            createdAt: "2026-05-12T09:59:00.000Z",
            dependsOn: [],
            evidence: [],
            eventCount: 1,
            events: [
              {
                content: "Write the smoke note",
                context: {
                  phase: "implementation",
                  reviewer_hint: "codex-review@gpt-6.1-sol",
                  status: "completed",
                  summary: "Write the smoke note",
                  task_id: "lifecycle-impl-smoke",
                },
                eventId: "impl-event",
                source: "codex-worker@gpt-6-luna",
                status: "completed",
                timestamp: "2026-05-12T09:59:00.000Z",
                type: "task_complete",
              },
            ],
            phase: "implementation",
            project: "operator-selected-project",
            requiredEvidence: [],
            status: "completed",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-smoke",
            taskType: "implementation",
            updatedAt: "2026-05-12T09:59:00.000Z",
          };
        },
        async requestTaskAction() {
          return {
            acceptedAction: "review",
            currentStatus: "completed",
            event: {
              content: "Requested lifecycle action: review",
              eventId: "action-event",
              project: "operator-selected-project",
              source: "codex-worker@gpt-6-luna",
              timestamp: "2026-05-12T10:00:00.000Z",
              type: "task_action_request",
            },
            requestedAssignedTo: "codex-review@gpt-6.1-sol",
            taskId: "lifecycle-impl-smoke",
          };
        },
        async listTasks() {
          return {
            count: 2,
            project: "operator-selected-project",
            statusFilter: "all",
            tasks: [
              {
                dependsOn: ["lifecycle-impl-smoke"],
                phase: "review",
                project: "operator-selected-project",
                reviewFor: "lifecycle-impl-smoke",
                status: "created",
                summary: "Review lifecycle-impl-smoke: Write the smoke note",
                taskId: "lifecycle-review-smoke",
                taskType: "implementation",
              },
            ],
            totalTasks: 2,
          };
        },
        async startTask() {
          throw new Error("startTask should not be called when an active review task exists");
        },
        async updateTask(input: Record<string, unknown>) {
          updateTaskCalls.push(input);
          return {
            content: input.content,
            context: input.context,
            eventId: "review-assign-event",
            project: input.project,
            source: input.source,
            timestamp: "2026-05-12T10:00:01.000Z",
            type: "task_update",
          };
        },
        async getTaskTeamState() {
          return {
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [],
              ready: true,
              summary: "Implementation can proceed from the current Runtime state.",
            },
            phase: "implementation",
            project: "operator-selected-project",
            status: "completed",
            summary: "Write the smoke note",
            taskId: "lifecycle-impl-smoke",
            wakeReadiness: {
              reason: "No registered workers advertise support for phase \"implementation\".",
              state: "no_eligible_worker",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      {
        projectionReaderConfig: { maxAgeSeconds: 60, path: undefined },
        workerLauncherPreflightGateProjects: [],
      },
    );

    const result = await service.sendToReview({
      source: "codex-worker@gpt-6-luna",
      taskId: "lifecycle-impl-smoke",
    });

    expect(updateTaskCalls).toHaveLength(1);
    expect(updateTaskCalls[0]!.assignedTo).toBe("codex-review@gpt-6.1-sol");
    expect(updateTaskCalls[0]!.status).toBe("assigned");
    expect(updateTaskCalls[0]!.taskId).toBe("lifecycle-review-smoke");
    expect(result.review_task_created).toBe(false);
    expect(result.review_task_id).toBe("lifecycle-review-smoke");
  });
});
