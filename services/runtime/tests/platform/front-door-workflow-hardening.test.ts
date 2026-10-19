import { describe, expect, test } from "bun:test";

import { FrontDoorCloseFlowService } from "../../src/features/front-door/close-flow.ts";
import { FrontDoorReviewFlowService } from "../../src/features/front-door/review-flow.ts";

describe("workflow hardening semantics", () => {
  test("prepareReviewFlow proceeds when send_to_review is allowed even if another next action is recommended", async () => {
    const sendCalls: Array<Record<string, unknown>> = [];
    const service = new FrontDoorReviewFlowService(
      {
        async getTask() {
          return {
            phase: "implementation",
            project: "project-a",
            reviewFor: undefined,
            summary: "Review allowed via allowed_actions",
            taskId: "task-review-allowed",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            allowed_actions: [
              {
                action: "send_to_review",
                reason: "Task may move to review when requested.",
              },
            ],
            recommended_next_action: {
              action: "update_task",
              reason: "Additional task context can still be added before review.",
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
              decision_ref: "ADR-allowed",
              depends_on: [],
              evidence: ["diff_link"],
              latest_review_verdict: null,
              required_evidence: ["review_note"],
              review_for: null,
              rework_of: null,
            },
          };
        },
      } as any,
      {
        async sendToReview(input: Record<string, unknown>) {
          sendCalls.push(input);
          return { front_door_action: "send_to_review" };
        },
      } as any,
    );

    const result = await service.prepareReviewFlow({
      source: "claude-desktop",
      taskId: "task-review-allowed",
    });

    expect(sendCalls).toEqual([
      {
        project: undefined,
        requestedReviewer: undefined,
        source: "claude-desktop",
        taskId: "task-review-allowed",
      },
    ]);
    expect(result.action_taken).toBe("send_to_review");
    expect(result.ready_for_review).toBe(true);
  });

  test("prepareCloseTransition prefers close_task when close phase is ready even if wake_worker was suggested", async () => {
    const service = new FrontDoorCloseFlowService(
      {
        async getTask() {
          return {
            project: "project-a",
            taskId: "task-close-precedence",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: {
              blockers: [],
            },
            phase: "close",
            recommended_next_action: {
              action: "close_task",
              reason: "Close-phase requirements are satisfied and the task can be completed.",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
    );

    const result = await service.prepareCloseTransition({ taskId: "task-close-precedence" });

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
      task_id: "task-close-precedence",
      workflow_failure_summary: null,
    });
  });
});
