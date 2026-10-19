import { describe, expect, test } from "bun:test";

import { FrontDoorReviewHandoffEvidenceService } from "../../src/features/front-door/review-handoff-evidence.ts";

describe("FrontDoorReviewHandoffEvidenceService", () => {
  test("returns richer evidence coverage and review readiness summary", async () => {
    const service = new FrontDoorReviewHandoffEvidenceService(
      {
        async getTask() {
          return {
            evidence: ["diff_link: src/example.ts at commit ff68a2ce"],
            latestReviewVerdict: {
              content: "Looks good overall.",
              evidence: ["review_note"],
              eventId: "evt-review-2",
              source: "reviewer-1",
              timestamp: "2026-05-09T20:00:00.000Z",
              verdict: "approved",
            },
            phase: "implementation",
            project: "project-a",
            requiredEvidence: ["diff_link", "review_note"],
            status: "completed",
            summary: "Implementation ready for richer review evidence handoff",
            taskId: "task-review-evidence",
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
              ready: false,
              summary: "Task cannot close yet because required evidence is still missing.",
            },
          };
        },
      } as any,
      {} as any,
    );

    const result = await service.summarizeEvidence({ taskId: "task-review-evidence" });

    expect(result).toEqual({
      front_door_action: "review_handoff_evidence",
      phase: "implementation",
      project: "project-a",
      review_handoff_evidence: {
        blockers: [
          {
            category: "missing_required_evidence",
            missing_evidence: ["review_note"],
            reason: "Task cannot close yet because required evidence is still missing.",
          },
        ],
        evidence: ["diff_link: src/example.ts at commit ff68a2ce"],
        evidence_coverage: {
          missing_required_evidence: ["review_note"],
          required_evidence: ["diff_link", "review_note"],
          satisfied_required_evidence: ["diff_link"],
        },
        latest_review_verdict: {
          content: "Looks good overall.",
          evidence: ["review_note"],
          event_id: "evt-review-2",
          source: "reviewer-1",
          timestamp: "2026-05-09T20:00:00.000Z",
          verdict: "approved",
        },
        review_ready: false,
        review_ready_reason: "Missing required evidence: review_note",
      },
      status: "completed",
      summary: "Implementation ready for richer review evidence handoff",
      task_id: "task-review-evidence",
    });
  });

  // azure-smoke-e2e-loop-5-review (2026-09-24): the reviewer asked about its own
  // review task, was shown that task's empty evidence, and requested rework on
  // an implementation that had recorded exactly what was asked.
  describe("for a review task", () => {
    const implementationEvidence = [
      "/Users/example/azure-smoke/e2e-loop-5.txt",
      "exact byte count: 14",
      "hex bytes: 653265206c6f6f702035206f6b0a",
    ];
    const tasks: Record<string, unknown> = {
      "impl-5": {
        evidence: implementationEvidence,
        phase: "implementation",
        project: "azure-smoke",
        requiredEvidence: [],
        status: "completed",
        summary: "Create e2e-loop-5.txt",
        taskId: "impl-5",
      },
      "impl-5-review": {
        evidence: [],
        phase: "review",
        project: "azure-smoke",
        requiredEvidence: [],
        reviewFor: "impl-5",
        status: "created",
        summary: "Review implementation task impl-5.",
        taskId: "impl-5-review",
      },
      "review-of-missing": {
        evidence: [],
        phase: "review",
        project: "azure-smoke",
        requiredEvidence: [],
        reviewFor: "impl-gone",
        status: "created",
        summary: "Review a task that cannot be read.",
        taskId: "review-of-missing",
      },
    };
    const service = new FrontDoorReviewHandoffEvidenceService(
      {
        async getTask(taskId: string) {
          const task = tasks[taskId];
          if (!task) throw new Error(`Task was not found: ${taskId}`);
          return task;
        },
        async getTaskTeamState() {
          return { lifecycleReadiness: { blockers: [], ready: false, summary: "awaiting verdict" } };
        },
      } as any,
      {} as any,
    );

    test("returns the reviewed implementation's own evidence", async () => {
      const result = await service.summarizeEvidence({ project: "azure-smoke", taskId: "impl-5-review" }) as any;

      // The review task itself still reports its own (empty) evidence ...
      expect(result.review_handoff_evidence.evidence).toEqual([]);
      // ... and now also the implementation the reviewer is judging.
      expect(result.review_handoff_evidence.reviewed_task).toEqual({
        evidence: implementationEvidence,
        evidence_coverage: {
          missing_required_evidence: [],
          required_evidence: [],
          satisfied_required_evidence: [],
        },
        status: "completed",
        summary: "Create e2e-loop-5.txt",
        task_id: "impl-5",
      });
    });

    test("reports an unreadable implementation as unreadable, never as evidence-less", async () => {
      const result = await service.summarizeEvidence({ project: "azure-smoke", taskId: "review-of-missing" }) as any;

      expect(result.review_handoff_evidence.reviewed_task).toMatchObject({
        task_id: "impl-gone",
        unreadable: true,
      });
      expect(result.review_handoff_evidence.reviewed_task.evidence).toBeUndefined();
    });
  });
});
