import { describe, expect, test } from "bun:test";

import { FrontDoorNextActionService } from "../../src/features/front-door/next-action.ts";
import { WorkflowFailureSummaryService } from "../../src/features/front-door/workflow-failure.ts";

describe("FrontDoorNextActionService", () => {
  test("recommends waking a worker when lifecycle and wake readiness are both ready", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            status: "created",
            summary: "Implement workflow read model",
            taskId: "task-a",
          };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex-worker@gpt-6-luna",
            eligibleWorkers: [
              {
                agentId: "codex-worker@gpt-6-luna",
                live: true,
                livenessReason: "heartbeat",
                livenessState: "live",
                phases: ["implementation"],
                registered: true,
              },
            ],
            lifecycleReadiness: { blockers: [], ready: true, summary: "Implementation can proceed." },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "created",
            summary: "Implement workflow read model",
            taskId: "task-a",
            taskType: "feature",
            wakeReadiness: { reason: "1 eligible worker matches the current lifecycle state.", state: "ready" },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return { count: 0, project: "project-a", results: [] };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-a" });

    expect(result.front_door_action).toBe("front_door_next_action_of");
    expect(result.recommended_next_action).toEqual({
      action: "wake_worker",
      reason: "Task is lifecycle-ready and an eligible worker is available.",
    });
    expect(result.recommended_next_actor).toEqual({
      agent_id: "codex-worker@gpt-6-luna",
      kind: "worker",
    });
    expect(result.allowed_actions).toEqual(
      expect.arrayContaining([
        {
          action: "wake_worker",
          reason: "Task is ready for continued execution by an eligible worker.",
        },
      ]),
    );
  });

  test("recommends the front door, not a worker, for a front-door-owned phase", async () => {
    // Coordinator deliberately does not dispatch research/design/decision/close --
    // they are operator-side work (FRONT_DOOR_OWNED_TASK_PHASES). This layer is the
    // second place expressing "who should act on this phase" and it was not updated
    // when the dispatch skip landed, so a research task was told to wake a worker
    // that would never be dispatched. Observed live as
    // recommended_next_actor: agy-review@agy on a research task.
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return { phase: "research", project: "project-a", status: "created", summary: "Research task", taskId: "task-research" };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: null,
            eligibleWorkers: [
              { agentId: "claude-review@haiku", live: true, livenessReason: "heartbeat", livenessState: "live", phases: ["review"], registered: true },
              { agentId: "codex-worker@gpt-6-luna", live: true, livenessReason: "heartbeat", livenessState: "live", phases: ["implementation", "rework"], registered: true },
            ],
            lifecycleReadiness: { blockers: [], ready: true, summary: "No Runtime lifecycle blocker is currently preventing progress." },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "research",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "created",
            summary: "Research task",
            taskId: "task-research",
            taskType: null,
            workerPresenceSource: { status: "loaded" },
            wakeReadiness: { reason: "2 eligible workers match the current lifecycle state.", state: "ready" },
          };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return { count: 0, project: "project-a", results: [] };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-research" });

    // No agent_id at all: naming one would point at a worker that cannot be reached.
    expect(result.recommended_next_actor).toEqual({ kind: "front_door" });
  });

  test("prefers a worker that declares the phase over whichever agent id sorts first", async () => {
    // eligibleWorkers is ordered by agent id, and the old code took [0]
    // unconditionally. With a review-only worker sorting ahead of an
    // implementation worker, that recommended the one that cannot do the work.
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return { phase: "implementation", project: "project-a", status: "created", summary: "Impl task", taskId: "task-impl" };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: null,
            eligibleWorkers: [
              { agentId: "claude-review@haiku", live: true, livenessReason: "heartbeat", livenessState: "live", phases: ["review"], registered: true },
              { agentId: "codex-worker@gpt-6-luna", live: true, livenessReason: "heartbeat", livenessState: "live", phases: ["implementation", "rework"], registered: true },
            ],
            lifecycleReadiness: { blockers: [], ready: true, summary: "Implementation can proceed." },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "created",
            summary: "Impl task",
            taskId: "task-impl",
            taskType: null,
            workerPresenceSource: { status: "loaded" },
            wakeReadiness: { reason: "2 eligible workers match the current lifecycle state.", state: "ready" },
          };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return { count: 0, project: "project-a", results: [] };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-impl" });

    expect(result.recommended_next_actor).toEqual({
      agent_id: "codex-worker@gpt-6-luna",
      kind: "worker",
    });
  });

  test("recommends resolving blockers when implementation readiness is missing", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            status: "created",
            summary: "Implement workflow read model",
            taskId: "task-a",
          };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex-worker@gpt-6-luna",
            eligibleWorkers: [
              {
                agentId: "codex-worker@gpt-6-luna",
                live: true,
                livenessReason: "heartbeat",
                livenessState: "live",
                phases: ["implementation"],
                registered: true,
              },
            ],
            lifecycleReadiness: {
              blockers: [
                {
                  category: "missing_decision_readiness",
                  reason: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
                },
              ],
              ready: false,
              summary: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
            },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "created",
            summary: "Implement workflow read model",
            taskId: "task-a",
            taskType: "feature",
            wakeReadiness: { reason: "1 eligible worker matches the current lifecycle state.", state: "ready" },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return { count: 0, project: "project-a", results: [] };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-a" });

    expect(result.recommended_next_action).toEqual({
      action: "resolve_blocker",
      reason: "Record or link the required decision/design readiness before implementation can proceed.",
    });
    expect(result.recommended_next_actor).toEqual({ kind: "front_door" });
    expect(result.workflow_failure_summary).toEqual({
      category: "lifecycle_blocked",
      code: "missing_decision_readiness",
      detail: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
      next_step: "Record or link the required design/decision readiness before implementation continues.",
      owner: "runtime",
      summary: "Blocked by lifecycle readiness: design or decision linkage is still missing.",
    });
    expect(result.disallowed_actions).toEqual(
      expect.arrayContaining([
        {
          action: "wake_worker",
          reason: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
        },
        {
          action: "send_to_review",
          reason: "Task is not currently in a state where review handoff is recommended.",
        },
      ]),
    );
  });

  test("recommends review handoff after completed implementation evidence is ready", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            status: "completed",
            summary: "Implementation ready for review",
            taskId: "task-ready-review",
          };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex-worker@gpt-6-luna",
            eligibleWorkers: [
              {
                agentId: "codex-worker@gpt-6-luna",
                live: true,
                livenessReason: "heartbeat",
                livenessState: "live",
                phases: ["implementation"],
                registered: true,
              },
            ],
            lifecycleReadiness: {
              blockers: [],
              ready: true,
              summary: "Implementation evidence is complete.",
            },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "completed",
            summary: "Implementation ready for review",
            taskId: "task-ready-review",
            taskType: "feature",
            wakeReadiness: {
              reason: "1 eligible worker matches the current lifecycle state.",
              state: "ready",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
        async listTasks() {
          return { count: 0, project: "project-a", statusFilter: "all", tasks: [], totalTasks: 0 };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return { count: 0, project: "project-a", results: [] };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-ready-review" });

    expect(result.recommended_next_action).toEqual({
      action: "send_to_review",
      reason: "Implementation evidence is complete; create and hand off the review task.",
    });
    expect(result.recommended_next_actor).toEqual({ kind: "front_door" });
    expect(result.allowed_actions).toEqual(
      expect.arrayContaining([
        {
          action: "send_to_review",
          reason: "A review task can be created now that implementation evidence is complete.",
        },
      ]),
    );
  });

  test("recommends close after completed implementation has an approved linked review", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            status: "completed",
            summary: "Implementation ready for close",
            taskId: "task-ready-close",
          };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex-worker@gpt-6-luna",
            eligibleWorkers: [
              {
                agentId: "codex-worker@gpt-6-luna",
                live: true,
                livenessReason: "heartbeat",
                livenessState: "live",
                phases: ["implementation"],
                registered: true,
              },
            ],
            lifecycleReadiness: {
              blockers: [],
              ready: true,
              summary: "Implementation evidence is complete.",
            },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "completed",
            summary: "Implementation ready for close",
            taskId: "task-ready-close",
            taskType: "feature",
            wakeReadiness: {
              reason: "1 eligible worker matches the current lifecycle state.",
              state: "ready",
            },
            workerPresenceSource: { status: "loaded" },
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
                reviewFor: "task-ready-close",
                status: "completed",
                summary: "Review task-ready-close",
                taskId: "task-ready-close-review",
                updatedAt: "2026-05-12T11:00:00.000Z",
              },
            ],
            totalTasks: 1,
          };
        },
      } as any,
      {} as any,
    );

    const result = await service.nextActionOf({ taskId: "task-ready-close" });

    expect(result.recommended_next_action).toEqual({
      action: "close_task",
      reason: "Linked review task task-ready-close-review recorded an approved verdict. Close handoff can proceed.",
    });
    expect(result.recommended_next_actor).toEqual({ kind: "front_door" });
    expect(result.allowed_actions).toEqual(
      expect.arrayContaining([
        {
          action: "close_task",
          reason: "Linked review task task-ready-close-review recorded an approved verdict.",
        },
      ]),
    );
    expect(result.allowed_actions).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "send_to_review" }),
      ]),
    );
  });

  test("does not recommend creating a duplicate review when a linked review is active", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            status: "completed",
            summary: "Implementation already in review",
            taskId: "task-active-review",
          };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex-worker@gpt-6-luna",
            eligibleWorkers: [
              {
                agentId: "codex-worker@gpt-6-luna",
                live: true,
                livenessReason: "heartbeat",
                livenessState: "live",
                phases: ["implementation"],
                registered: true,
              },
            ],
            lifecycleReadiness: {
              blockers: [],
              ready: true,
              summary: "Implementation evidence is complete.",
            },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "completed",
            summary: "Implementation already in review",
            taskId: "task-active-review",
            taskType: "feature",
            wakeReadiness: {
              reason: "1 eligible worker matches the current lifecycle state.",
              state: "ready",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
        async listTasks() {
          return {
            count: 1,
            project: "project-a",
            statusFilter: "all",
            tasks: [
              {
                latestReviewVerdict: undefined,
                phase: "review",
                project: "project-a",
                reviewFor: "task-active-review",
                status: "in_progress",
                summary: "Review task-active-review",
                taskId: "task-active-review-review",
                updatedAt: "2026-05-12T11:00:00.000Z",
              },
            ],
            totalTasks: 1,
          };
        },
      } as any,
      {} as any,
    );

    const result = await service.nextActionOf({ taskId: "task-active-review" });

    expect(result.recommended_next_action).toEqual({
      action: "record_review_verdict",
      reason: "A linked review task is already active and needs an explicit review verdict.",
    });
    expect(result.allowed_actions).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "send_to_review" }),
      ]),
    );
  });

  test("reports completed close-phase tasks as terminal", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "close",
            project: "project-a",
            status: "completed",
            summary: "Closed task",
            taskId: "task-closed",
          };
        },
        async listTasks() {
          return { tasks: [] };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: undefined,
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [
                {
                  category: "missing_lesson_capture",
                  reason: "Task cannot close yet because no linked lesson event has been captured.",
                },
              ],
              ready: false,
              summary: "Task cannot close yet because no linked lesson event has been captured.",
            },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "close",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "completed",
            summary: "Closed task",
            taskId: "task-closed",
            taskType: "feature",
            wakeReadiness: {
              reason: "No eligible worker matches the current lifecycle state.",
              state: "no_eligible_worker",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return { count: 0, project: "project-a", results: [] };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-closed" });

    expect(result.recommended_next_action).toEqual({
      action: "update_task",
      reason: "Task is already completed.",
    });
    expect(result.workflow_failure_summary).toBeNull();
    expect(result.allowed_actions).toEqual([
      {
        action: "update_task",
        reason: "Task can always accept additional progress, evidence, or status updates.",
      },
    ]);
    expect(result.disallowed_actions).toEqual(
      expect.arrayContaining([
        {
          action: "close_task",
          reason: "Task is already completed.",
        },
        {
          action: "capture_lesson",
          reason: "Lesson capture is only required when close-phase readiness says a lesson is missing.",
        },
      ]),
    );
  });

  test("recommends capturing a lesson when close phase is blocked on lesson capture", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "close",
            project: "project-a",
            status: "in_progress",
            summary: "Close workflow task",
            taskId: "task-close",
          };
        },
        async listTasks() {
          return { tasks: [] };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: undefined,
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [
                {
                  category: "missing_lesson_capture",
                  reason: "Task cannot close yet because no linked lesson event has been captured.",
                },
              ],
              ready: false,
              summary: "Task cannot close yet because no linked lesson event has been captured.",
            },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "close",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "in_progress",
            summary: "Close workflow task",
            taskId: "task-close",
            taskType: "closeout",
            wakeReadiness: { reason: "No registered workers advertise support for phase \"close\".", state: "no_eligible_worker" },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return { count: 0, project: "project-a", results: [] };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-close" });

    expect(result.recommended_next_action).toEqual({
      action: "capture_lesson",
      reason: "Close-phase work needs a linked lesson before it can complete.",
    });
    expect(result.workflow_failure_summary).toEqual({
      category: "close_blocked",
      code: "missing_lesson_capture",
      detail: "Task cannot close yet because no linked lesson event has been captured.",
      next_step: "Capture a linked lesson event for this task before closing it.",
      owner: "runtime",
      summary: "Blocked by close requirements: lesson capture is still missing.",
    });
    expect(result.allowed_actions).toEqual(
      expect.arrayContaining([
        {
          action: "capture_lesson",
          reason: "Capture the required lesson so close can proceed.",
        },
      ]),
    );
  });

  test("surfaces runtime workflow failure summary for assigned worker phase mismatch", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            status: "created",
            summary: "Assigned reviewer-only worker cannot implement",
            taskId: "task-phase-mismatch",
          };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: "reviewer-only",
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [
                {
                  category: "no_eligible_worker",
                  reason: 'Assigned worker "reviewer-only" does not advertise support for phase "implementation".',
                },
              ],
              ready: false,
              summary: 'Assigned worker "reviewer-only" does not advertise support for phase "implementation".',
            },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "created",
            summary: "Assigned reviewer-only worker cannot implement",
            taskId: "task-phase-mismatch",
            taskType: "feature",
            wakeReadiness: {
              reason: 'Assigned worker "reviewer-only" does not advertise support for phase "implementation".',
              state: "no_eligible_worker",
            },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return { count: 0, project: "project-a", results: [] };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-phase-mismatch" });

    expect(result.workflow_failure_summary).toEqual({
      category: "routing_blocked",
      code: "assigned_worker_phase_mismatch",
      detail: 'Assigned worker "reviewer-only" does not advertise support for phase "implementation".',
      next_step:
        "Reassign the task to a worker that advertises support for this phase, or update the worker registry.",
      owner: "runtime",
      summary: "Blocked by phase/role mismatch: the assigned worker does not advertise support for this phase.",
    });
  });

  test("surfaces coordinator rationale when lifecycle blockers do not explain a route failure", async () => {
    const service = new FrontDoorNextActionService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            status: "blocked",
            summary: "Dispatch blocked by missing route",
            taskId: "task-route",
          };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: "registered-but-unroutable-worker",
            eligibleWorkers: [],
            lifecycleReadiness: {
              blockers: [],
              ready: true,
              summary: "Task is otherwise lifecycle-ready.",
            },
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "blocked",
            summary: "Dispatch blocked by missing route",
            taskId: "task-route",
            taskType: "feature",
            wakeReadiness: { reason: "Task is otherwise wake-ready.", state: "ready" },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {} as any,
      new WorkflowFailureSummaryService({
        async listEvents() {
          return {
            count: 1,
            project: "project-a",
            results: [
              {
                content: "Escalated route miss.",
                context: {
                  dispatch_rationale_code: "route_not_found",
                  dispatch_rationale_detail:
                    'No executor profile matched task "task-route" in project "project-a" for target agent "registered-but-unroutable-worker" in phase "implementation".',
                  dispatch_rationale_remediation: {
                    action_required: "Register a matching profile.",
                    remediation_kind: "executor_profile_zero_match",
                  },
                  work_id: "task-route",
                },
                eventId: "evt-1",
                project: "project-a",
                source: "coordinator",
                timestamp: "2026-05-09T12:00:00.000Z",
                type: "coordination_escalated",
              },
            ],
          };
        },
      } as any),
    );

    const result = await service.nextActionOf({ taskId: "task-route" });

    expect(result.workflow_failure_summary).toEqual({
      category: "routing_blocked",
      code: "route_not_found",
      detail:
        'No executor profile matched task "task-route" in project "project-a" for target agent "registered-but-unroutable-worker" in phase "implementation".',
      next_step: "Change the assignee or add a matching executor profile for this task.",
      owner: "coordinator",
      remediation: {
        action_required: "Register a matching profile.",
        remediation_kind: "executor_profile_zero_match",
      },
      source_event_type: "coordination_escalated",
      summary: "Blocked by Coordinator routing: no executor profile matches the task.",
    });
  });
});
