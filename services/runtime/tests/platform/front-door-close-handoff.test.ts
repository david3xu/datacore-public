import { describe, expect, test } from "bun:test";

import { FrontDoorCloseHandoffService } from "../../src/features/front-door/close-handoff.ts";

describe("FrontDoorCloseHandoffService", () => {
  test("returns richer close handoff with evidence coverage and missing requirements", async () => {
    const service = new FrontDoorCloseHandoffService(
      {
        async getTask() {
          return {
            evidence: ["diff_link"],
            latestReviewVerdict: {
              content: "Approved for close.",
              evidence: ["review_note"],
              eventId: "evt-close-review",
              source: "reviewer-1",
              timestamp: "2026-05-09T21:00:00.000Z",
              verdict: "approved",
            },
            phase: "close",
            project: "project-a",
            requiredEvidence: ["diff_link", "review_note", "lesson_link"],
            reviewFor: undefined,
            reworkOf: undefined,
            status: "in_progress",
            summary: "Close handoff task",
            taskId: "task-close-handoff",
          };
        },
      } as any,
      {
        async prepareCloseTransition() {
          return {
            front_door_action: "prepare_close_transition",
            missing_close_requirements: ["linked lesson capture"],
            project: "project-a",
            ready_for_close: false,
            close_ready_reason: "Missing close requirements: linked lesson capture",
            close_transition_state: "blocked",
            task_id: "task-close-handoff",
            workflow_failure_summary: {
              category: "close_blocked",
              code: "missing_lesson_capture",
              detail: "Close-phase work needs a linked lesson before it can complete.",
              next_step: "Write or link a lesson event to the task before closing.",
              owner: "runtime",
              summary: "Blocked by close requirements: a lesson is still missing.",
            },
          };
        },
      } as any,
    );

    const result = await service.handoffOf({ taskId: "task-close-handoff" });

    expect(result).toEqual({
      close_handoff: {
        close_ready: false,
        close_ready_reason: "Missing close requirements: linked lesson capture",
        close_transition_state: "blocked",
        evidence: ["diff_link"],
        evidence_coverage: {
          missing_required_evidence: ["review_note", "lesson_link"],
          required_evidence: ["diff_link", "review_note", "lesson_link"],
          satisfied_required_evidence: ["diff_link"],
        },
        latest_review_verdict: {
          content: "Approved for close.",
          evidence: ["review_note"],
          event_id: "evt-close-review",
          source: "reviewer-1",
          timestamp: "2026-05-09T21:00:00.000Z",
          verdict: "approved",
        },
        missing_close_requirements: ["linked lesson capture"],
        review_for: null,
        rework_of: null,
        workflow_failure_summary: {
          category: "close_blocked",
          code: "missing_lesson_capture",
          detail: "Close-phase work needs a linked lesson before it can complete.",
          next_step: "Write or link a lesson event to the task before closing.",
          owner: "runtime",
          summary: "Blocked by close requirements: a lesson is still missing.",
        },
      },
      front_door_action: "close_handoff_of",
      phase: "close",
      project: "project-a",
      status: "in_progress",
      summary: "Close handoff task",
      task_id: "task-close-handoff",
    });
  });

  test("reports already completed tasks without a misleading not-ready reason", async () => {
    const service = new FrontDoorCloseHandoffService(
      {
        async getTask() {
          return {
            evidence: ["code_change", "test_output"],
            latestReviewVerdict: null,
            phase: "review",
            project: "project-a",
            requiredEvidence: ["code_change"],
            reviewFor: "implementation-task",
            reworkOf: undefined,
            status: "completed",
            summary: "Completed review task",
            taskId: "review-task",
          };
        },
      } as any,
      {
        async prepareCloseTransition() {
          return {
            close_ready_reason: "Task is already completed.",
            close_transition_state: "completed",
            front_door_action: "prepare_close_transition",
            missing_close_requirements: [],
            project: "project-a",
            ready_for_close: false,
            recommended_next_action: null,
            task_id: "review-task",
            workflow_failure_summary: null,
          };
        },
      } as any,
    );

    const result = await service.handoffOf({ taskId: "review-task" });

    expect(result).toEqual({
      close_handoff: {
        close_ready: false,
        close_ready_reason: "Task is already completed.",
        close_transition_state: "completed",
        evidence: ["code_change", "test_output"],
        evidence_coverage: {
          missing_required_evidence: [],
          required_evidence: ["code_change"],
          satisfied_required_evidence: ["code_change"],
        },
        latest_review_verdict: null,
        missing_close_requirements: [],
        review_for: "implementation-task",
        rework_of: null,
        workflow_failure_summary: null,
      },
      front_door_action: "close_handoff_of",
      phase: "review",
      project: "project-a",
      status: "completed",
      summary: "Completed review task",
      task_id: "review-task",
    });
  });

  test("surfaces the latest review verdict from a linked review task", async () => {
    const service = new FrontDoorCloseHandoffService(
      {
        async getTask() {
          return {
            evidence: ["smoke_test_note: CLI output confirms the smoke passed"],
            latestReviewVerdict: null,
            phase: "implementation",
            project: "project-a",
            requiredEvidence: ["smoke_test_note"],
            reviewFor: undefined,
            reworkOf: undefined,
            status: "completed",
            summary: "Completed implementation task",
            taskId: "implementation-task",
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
                reviewFor: "implementation-task",
                status: "completed",
                summary: "Review implementation-task",
                taskId: "implementation-task-review",
                updatedAt: "2026-05-12T11:00:00.000Z",
              },
            ],
            totalTasks: 1,
          };
        },
      } as any,
      {
        async prepareCloseTransition() {
          return {
            close_ready_reason: "Close-phase requirements are satisfied and the task can be completed.",
            close_transition_state: "ready",
            front_door_action: "prepare_close_transition",
            missing_close_requirements: [],
            project: "project-a",
            ready_for_close: true,
            recommended_next_action: {
              action: "close_task",
              reason: "Linked review task implementation-task-review recorded an approved verdict. Close handoff can proceed.",
            },
            task_id: "implementation-task",
            workflow_failure_summary: null,
          };
        },
      } as any,
    );

    const result = await service.handoffOf({ taskId: "implementation-task" });

    expect(result.close_handoff.latest_review_verdict).toEqual({
      content: "Approved.",
      evidence: ["review_note"],
      event_id: "evt-review",
      source: "reviewer-1",
      timestamp: "2026-05-12T11:00:00.000Z",
      verdict: "approved",
    });
    expect(result.close_handoff.close_ready).toBe(true);
    expect(result.close_handoff.close_transition_state).toBe("ready");
    expect(result.close_handoff.evidence_coverage).toEqual({
      missing_required_evidence: [],
      required_evidence: ["smoke_test_note"],
      satisfied_required_evidence: ["smoke_test_note"],
    });
  });

  test("keeps the linked review verdict visible after the implementation task enters close", async () => {
    const service = new FrontDoorCloseHandoffService(
      {
        async getTask() {
          return {
            evidence: ["smoke_test_note: CLI output confirms the smoke passed"],
            latestReviewVerdict: null,
            phase: "close",
            project: "project-a",
            requiredEvidence: ["smoke_test_note"],
            reviewFor: undefined,
            reworkOf: undefined,
            status: "blocked",
            summary: "Close handoff task",
            taskId: "implementation-task",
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
                reviewFor: "implementation-task",
                status: "completed",
                summary: "Review implementation-task",
                taskId: "implementation-task-review",
                updatedAt: "2026-05-12T11:00:00.000Z",
              },
            ],
            totalTasks: 1,
          };
        },
      } as any,
      {
        async prepareCloseTransition() {
          return {
            close_ready_reason: "Missing close requirements: blocked task resolution",
            close_transition_state: "blocked",
            front_door_action: "prepare_close_transition",
            missing_close_requirements: ["blocked task resolution"],
            project: "project-a",
            ready_for_close: false,
            task_id: "implementation-task",
            workflow_failure_summary: null,
          };
        },
      } as any,
    );

    const result = await service.handoffOf({ taskId: "implementation-task" });

    expect(result.close_handoff.latest_review_verdict).toEqual({
      content: "Approved.",
      evidence: ["review_note"],
      event_id: "evt-review",
      source: "reviewer-1",
      timestamp: "2026-05-12T11:00:00.000Z",
      verdict: "approved",
    });
    expect(result.close_handoff.close_ready).toBe(false);
  });
});
