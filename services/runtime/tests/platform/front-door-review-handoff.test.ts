import { describe, expect, test } from "bun:test";

import { FrontDoorReviewHandoffService } from "../../src/features/front-door/review-handoff.ts";

describe("FrontDoorReviewHandoffService", () => {
  test("returns structured review handoff context for a task", async () => {
    const service = new FrontDoorReviewHandoffService(
      {
        async getTask() {
          return {
            decisionRef: "ADR-review-handoff",
            dependsOn: ["design-1"],
            evidence: ["diff_link"],
            latestReviewVerdict: {
              content: "Looks good with one small note.",
              evidence: ["review_note"],
              eventId: "evt-review-1",
              source: "reviewer-1",
              timestamp: "2026-05-09T12:00:00.000Z",
              verdict: "approved",
            },
            phase: "implementation",
            project: "project-a",
            requiredEvidence: ["diff_link", "review_note"],
            reviewFor: undefined,
            reworkOf: undefined,
            status: "completed",
            summary: "Implementation ready for review handoff",
            taskId: "task-review",
          };
        },
        async getTaskTeamState() {
          return {
            lifecycleReadiness: {
              blockers: [
                {
                  category: "missing_required_evidence",
                  missingEvidence: ["review_note"],
                  reason: "Task cannot close yet because required evidence is still missing.",
                },
              ],
            },
          };
        },
      } as any,
      {} as any,
    );

    const result = await service.handoffOf({ taskId: "task-review" });

    expect(result).toEqual({
      front_door_action: "review_handoff_of",
      phase: "implementation",
      project: "project-a",
      review_handoff: {
        blockers: [
          {
            category: "missing_required_evidence",
            missing_evidence: ["review_note"],
            reason: "Task cannot close yet because required evidence is still missing.",
          },
        ],
        decision_ref: "ADR-review-handoff",
        depends_on: ["design-1"],
        evidence: ["diff_link"],
        latest_review_verdict: {
          content: "Looks good with one small note.",
          evidence: ["review_note"],
          event_id: "evt-review-1",
          source: "reviewer-1",
          timestamp: "2026-05-09T12:00:00.000Z",
          verdict: "approved",
        },
        required_evidence: ["diff_link", "review_note"],
        review_for: null,
        rework_of: null,
      },
      status: "completed",
      summary: "Implementation ready for review handoff",
      task_id: "task-review",
    });
  });

  test("for a review task, also returns the reviewed implementation's evidence", async () => {
    // azure-smoke-e2e-loop-5-review: the reviewer's own review task has no
    // evidence; the implementation it judges does, one review_for hop away.
    const tasks: Record<string, unknown> = {
      "impl-5": {
        evidence: ["exact byte count: 14"],
        phase: "implementation",
        project: "azure-smoke",
        requiredEvidence: [],
        status: "completed",
        summary: "Create e2e-loop-5.txt",
        taskId: "impl-5",
      },
      "impl-5-review": {
        dependsOn: ["impl-5"],
        evidence: [],
        phase: "review",
        project: "azure-smoke",
        requiredEvidence: [],
        reviewFor: "impl-5",
        status: "created",
        summary: "Review implementation task impl-5.",
        taskId: "impl-5-review",
      },
    };
    const service = new FrontDoorReviewHandoffService(
      {
        async getTask(taskId: string) {
          return tasks[taskId];
        },
        async getTaskTeamState() {
          return { lifecycleReadiness: { blockers: [] } };
        },
      } as any,
      {} as any,
    );

    const result = await service.handoffOf({ project: "azure-smoke", taskId: "impl-5-review" }) as any;

    expect(result.review_handoff.review_for).toBe("impl-5");
    expect(result.review_handoff.reviewed_task.task_id).toBe("impl-5");
    expect(result.review_handoff.reviewed_task.evidence).toEqual(["exact byte count: 14"]);
  });
});
