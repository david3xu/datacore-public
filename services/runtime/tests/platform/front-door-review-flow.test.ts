import { describe, expect, test } from "bun:test";

import { FrontDoorReviewFlowService } from "../../src/features/front-door/review-flow.ts";

describe("FrontDoorReviewFlowService", () => {
  test("returns blocked response when review is not yet valid", async () => {
    const service = new FrontDoorReviewFlowService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            summary: "Implementation missing review readiness",
            taskId: "task-blocked-review",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            recommended_next_action: {
              action: "update_task",
              reason: "Add the missing required evidence before review handoff.",
            },
            workflow_failure_summary: {
              category: "lifecycle_blocked",
              code: "missing_required_evidence",
              detail: "Task cannot close yet because required evidence is still missing.",
              next_step: "Add the missing required evidence entries before closing the task.",
              owner: "runtime",
              summary: "Blocked by close requirements: required evidence is still missing.",
            },
          };
        },
      } as any,
      {
        async handoffOf() {
          throw new Error("handoffOf should not be called when review is blocked");
        },
      } as any,
      {
        async sendToReview() {
          throw new Error("sendToReview should not be called when review is blocked");
        },
      } as any,
    );

    const result = await service.prepareReviewFlow({
      source: "claude-desktop",
      taskId: "task-blocked-review",
    });

    expect(result).toEqual({
      action_taken: "none",
      front_door_action: "prepare_review_flow",
      project: "project-a",
      ready_for_review: false,
      recommended_next_action: {
        action: "update_task",
        reason: "Add the missing required evidence before review handoff.",
      },
      review_handoff: null,
      task_id: "task-blocked-review",
      workflow_failure_summary: {
        category: "lifecycle_blocked",
        code: "missing_required_evidence",
        detail: "Task cannot close yet because required evidence is still missing.",
        next_step: "Add the missing required evidence entries before closing the task.",
        owner: "runtime",
        summary: "Blocked by close requirements: required evidence is still missing.",
      },
    });
  });

  test("reuses existing review context when review flow already exists", async () => {
    const service = new FrontDoorReviewFlowService(
      {
        async getTask() {
          return {
            phase: "review",
            project: "project-a",
            reviewFor: "impl-1",
            summary: "Existing review task",
            taskId: "review-task-1",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            recommended_next_action: {
              action: "record_review_verdict",
              reason: "Review-phase work should end with an explicit review verdict.",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
      {
        async handoffOf() {
          return {
            review_handoff: {
              blockers: [],
              decision_ref: "ADR-review",
              depends_on: ["impl-1"],
              evidence: ["diff_link"],
              latest_review_verdict: null,
              required_evidence: ["review_note"],
              review_for: "impl-1",
              rework_of: null,
            },
          };
        },
      } as any,
      {
        async sendToReview() {
          throw new Error("sendToReview should not be called when reusing review context");
        },
      } as any,
    );

    const result = await service.prepareReviewFlow({
      source: "claude-desktop",
      taskId: "review-task-1",
    });

    expect(result).toEqual({
      action_taken: "reuse_existing_review_context",
      front_door_action: "prepare_review_flow",
      project: "project-a",
      ready_for_review: true,
      recommended_next_action: {
        action: "record_review_verdict",
        reason: "Review-phase work should end with an explicit review verdict.",
      },
      review_handoff: {
        blockers: [],
        decision_ref: "ADR-review",
        depends_on: ["impl-1"],
        evidence: ["diff_link"],
        latest_review_verdict: null,
        required_evidence: ["review_note"],
        review_for: "impl-1",
        rework_of: null,
      },
      task_id: "review-task-1",
      workflow_failure_summary: null,
    });
  });

  test("sends task to review when Runtime says review can proceed", async () => {
    const sendToReviewCalls: Array<Record<string, unknown>> = [];

    const service = new FrontDoorReviewFlowService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            summary: "Ready for review",
            taskId: "impl-ready-review",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            recommended_next_action: {
              action: "send_to_review",
              reason: "Implementation is ready to move into review.",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
      {
        async handoffOf() {
          return {
            review_handoff: {
              blockers: [],
              decision_ref: "ADR-ready",
              depends_on: ["impl-ready-review"],
              evidence: ["diff_link", "review_note"],
              latest_review_verdict: null,
              required_evidence: ["review_note"],
              review_for: "impl-ready-review",
              rework_of: null,
            },
          };
        },
      } as any,
      {
        async sendToReview(input: Record<string, unknown>) {
          sendToReviewCalls.push(input);
          return {
            front_door_action: "send_to_review",
            review_task_id: "review-ready-review",
          };
        },
      } as any,
    );

    const result = await service.prepareReviewFlow({
      requestedReviewer: "reviewer-1",
      source: "claude-desktop",
      taskId: "impl-ready-review",
    });

    expect(sendToReviewCalls).toEqual([
      {
        project: undefined,
        requestedReviewer: "reviewer-1",
        source: "claude-desktop",
        taskId: "impl-ready-review",
      },
    ]);

    expect(result).toEqual({
      action_taken: "send_to_review",
      front_door_action: "prepare_review_flow",
      project: "project-a",
      ready_for_review: true,
      recommended_next_action: {
        action: "record_review_verdict",
        reason: "Review work is ready for an explicit Runtime review verdict.",
      },
      review_handoff: {
        blockers: [],
        decision_ref: "ADR-ready",
        depends_on: ["impl-ready-review"],
        evidence: ["diff_link", "review_note"],
        latest_review_verdict: null,
        required_evidence: ["review_note"],
        review_for: "impl-ready-review",
        rework_of: null,
      },
      task_id: "review-ready-review",
      workflow_failure_summary: null,
    });
  });

  test("creates the review task even when a stale unrelated routing failure is present", async () => {
    // Regression for the ordinary-path dead end observed across three live runs.
    //
    // A task created at research phase is escalated immediately by Coordinator
    // with route_not_found, because no executor profile covers research. That
    // summary persists after the task advances to implementation and completes,
    // so review becomes genuinely ready while the task still carries a routing
    // failure from a phase it left. The old guard bailed on ANY
    // workflow_failure_summary, so it returned action_taken: "none" and
    // ready_for_review: false while recommending send_to_review in the same
    // payload. The summary below is the exact shape seen live.
    const sendToReviewCalls: Array<Record<string, unknown>> = [];
    const staleRoutingFailure = {
      category: "routing_blocked",
      code: "route_not_found",
      detail: "No executor profile matched task \"impl-stale-route\" in project \"project-a\" in phase \"research\".",
      next_step: "Change the assignee or add a matching executor profile for this task.",
      owner: "coordinator",
      summary: "Blocked by Coordinator routing: no executor profile matches the task.",
    };

    const service = new FrontDoorReviewFlowService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            summary: "Completed implementation carrying a stale research-phase routing failure",
            taskId: "impl-stale-route",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            allowed_actions: [
              { action: "update_task", reason: "Task can always accept additional progress." },
              { action: "send_to_review", reason: "A review task can be created now that implementation evidence is complete." },
            ],
            recommended_next_action: {
              action: "send_to_review",
              reason: "Implementation evidence is complete; create and hand off the review task.",
            },
            workflow_failure_summary: staleRoutingFailure,
          };
        },
      } as any,
      {
        async handoffOf() {
          return {
            review_handoff: {
              blockers: [],
              latest_review_verdict: null,
              review_for: "impl-stale-route",
              rework_of: null,
            },
          };
        },
      } as any,
      {
        async sendToReview(input: Record<string, unknown>) {
          sendToReviewCalls.push(input);
          return {
            front_door_action: "send_to_review",
            review_task_id: "impl-stale-route-review",
          };
        },
      } as any,
    );

    const result = await service.prepareReviewFlow({
      source: "claude-desktop",
      taskId: "impl-stale-route",
    });

    // The whole point: the review task is actually created.
    expect(sendToReviewCalls).toHaveLength(1);
    expect(result.action_taken).toBe("send_to_review");
    expect(result.ready_for_review).toBe(true);
    expect(result.task_id).toBe("impl-stale-route-review");

    // The stale failure is surfaced rather than suppressed, so the operator can
    // still see the underlying dispatch problem.
    expect(result.workflow_failure_summary).toEqual(staleRoutingFailure);
  });

  test("still refuses to send to review when Runtime does not allow it, summary or not", async () => {
    // Guards the other half of the change: dropping workflow_failure_summary from
    // the gate must not make the gate permissive. allowed_actions is now the only
    // signal, so a payload with no send_to_review entry must still block even
    // when nothing has failed.
    const service = new FrontDoorReviewFlowService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            summary: "In-progress implementation",
            taskId: "impl-not-ready",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            allowed_actions: [
              { action: "update_task", reason: "Task can always accept additional progress." },
              { action: "wake_worker", reason: "Task is ready for continued execution." },
            ],
            recommended_next_action: {
              action: "wake_worker",
              reason: "Implementation is still in progress.",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
      {
        async handoffOf() {
          throw new Error("handoffOf should not be called when review is not allowed");
        },
      } as any,
      {
        async sendToReview() {
          throw new Error("sendToReview should not be called when review is not allowed");
        },
      } as any,
    );

    const result = await service.prepareReviewFlow({
      source: "claude-desktop",
      taskId: "impl-not-ready",
    });

    expect(result.action_taken).toBe("none");
    expect(result.ready_for_review).toBe(false);
    expect(result.review_handoff).toBeNull();
  });

  test("does not treat an implementation worker recommendation as a reviewer mismatch", async () => {
    const sendToReviewCalls: Array<Record<string, unknown>> = [];

    const service = new FrontDoorReviewFlowService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            summary: "Ready for review",
            taskId: "impl-ready-review",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            recommended_next_action: {
              action: "send_to_review",
              reason: "Implementation is ready to move into review.",
            },
            recommended_next_actor: {
              agent_id: "codex-worker@gpt-6-luna",
              kind: "worker",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
      {
        async handoffOf() {
          return {
            review_handoff: {
              blockers: [],
              evidence: [],
              latest_review_verdict: null,
              required_evidence: [],
              review_for: "impl-ready-review",
              rework_of: null,
            },
          };
        },
      } as any,
      {
        async sendToReview(input: Record<string, unknown>) {
          sendToReviewCalls.push(input);
          return {
            front_door_action: "send_to_review",
            review_task_id: "review-ready-review",
          };
        },
      } as any,
    );

    const result = await service.prepareReviewFlow({
      requestedReviewer: "codex-review@gpt-6.1-sol",
      source: "claude-desktop",
      taskId: "impl-ready-review",
    });

    expect(sendToReviewCalls).toHaveLength(1);
    expect(result.action_taken).toBe("send_to_review");
    expect(result.task_id).toBe("review-ready-review");
    expect(result.workflow_failure_summary).toBeNull();
  });

  test("rejects a requested reviewer that conflicts with the current Runtime recommendation", async () => {
    const service = new FrontDoorReviewFlowService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            summary: "Reviewer mismatch",
            taskId: "impl-reviewer-mismatch",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            recommended_next_action: {
              action: "send_to_review",
              reason: "Implementation is ready to move into review.",
            },
            recommended_next_actor: {
              agent_id: "reviewer-expected",
              kind: "reviewer",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
      {
        async handoffOf() {
          throw new Error("handoffOf should not be called when reviewer selection is blocked");
        },
      } as any,
      {
        async sendToReview() {
          throw new Error("sendToReview should not be called when reviewer selection is blocked");
        },
      } as any,
    );

    const result = await service.prepareReviewFlow({
      requestedReviewer: "reviewer-other",
      source: "claude-desktop",
      taskId: "impl-reviewer-mismatch",
    });

    expect(result).toEqual({
      action_taken: "none",
      front_door_action: "prepare_review_flow",
      project: "project-a",
      ready_for_review: false,
      recommended_next_action: {
        action: "send_to_review",
        reason: "Implementation is ready to move into review.",
      },
      review_handoff: null,
      task_id: "impl-reviewer-mismatch",
      workflow_failure_summary: {
        category: "routing_blocked",
        code: "requested_reviewer_mismatch",
        detail: 'Requested reviewer "reviewer-other" does not match the currently recommended reviewer "reviewer-expected".',
        next_step: "Use the recommended reviewer or reassign the task before preparing review flow.",
        owner: "runtime",
        summary: "Blocked by reviewer selection: the requested reviewer does not match the current Runtime recommendation.",
      },
    });
  });
});
