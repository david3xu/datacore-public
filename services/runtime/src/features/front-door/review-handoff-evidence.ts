import { summarizeTaskEvidenceCoverage } from "@datacore/lifecycle-vocabulary";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import type { TasksService } from "../tasks/service.js";
import type { WorkersService } from "../workers/service.js";

interface ReviewHandoffEvidenceInput {
  readonly project?: string;
  readonly taskId: string;
}

export class FrontDoorReviewHandoffEvidenceService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly workersService: WorkersService,
  ) {}

  async summarizeEvidence(
    input: ReviewHandoffEvidenceInput,
  ): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const teamState = await this.tasksService.getTaskTeamState(
      {
        project: input.project,
        taskId: input.taskId,
      },
      this.workersService,
    );

    const coverage = summarizeTaskEvidenceCoverage(task.requiredEvidence, task.evidence);
    const reviewReady = coverage.missing.length === 0 && teamState.lifecycleReadiness.ready;

    // A reviewer naturally asks about the review task it holds, whose own
    // evidence is empty until it records a verdict. The evidence it has to judge
    // belongs to the implementation named by review_for, and this read model used
    // to leave that one hop away: codex-review@gpt-5.6-terra was told the
    // implementation had "no evidence" while it had recorded exactly the
    // requested path, byte count and hex, and requested rework on correct work
    // (azure-smoke-e2e-loop-5-review, 2026-09-24). Resolve it here.
    const reviewedTask = await resolveReviewedTaskEvidence(this.tasksService, task.reviewFor, input.project);

    return {
      front_door_action: "review_handoff_evidence",
      phase: task.phase ?? null,
      project: task.project,
      review_handoff_evidence: {
        blockers: teamState.lifecycleReadiness.blockers.map((blocker) => ({
          category: blocker.category,
          ...(blocker.missingEvidence ? { missing_evidence: blocker.missingEvidence } : {}),
          reason: blocker.reason,
          ...(blocker.relatedTaskId ? { related_task_id: blocker.relatedTaskId } : {}),
        })),
        evidence: task.evidence,
        evidence_coverage: {
          missing_required_evidence: coverage.missing,
          required_evidence: task.requiredEvidence,
          satisfied_required_evidence: coverage.satisfied,
        },
        latest_review_verdict: task.latestReviewVerdict
          ? {
              content: task.latestReviewVerdict.content,
              evidence: task.latestReviewVerdict.evidence,
              event_id: task.latestReviewVerdict.eventId,
              source: task.latestReviewVerdict.source,
              timestamp: task.latestReviewVerdict.timestamp,
              verdict: task.latestReviewVerdict.verdict,
            }
          : null,
        review_ready: reviewReady,
        review_ready_reason: reviewReady
          ? "Required evidence is satisfied and Runtime lifecycle readiness allows review handoff."
          : coverage.missing.length > 0
            ? `Missing required evidence: ${coverage.missing.join(", ")}`
            : teamState.lifecycleReadiness.summary,
        ...(reviewedTask ? { reviewed_task: reviewedTask } : {}),
      },
      status: task.status,
      summary: task.summary,
      task_id: task.taskId,
    };
  }
}

/**
 * The implementation a review task reviews, with its own recorded evidence and
 * coverage -- the thing the reviewer is actually judging. Undefined for a task
 * that is not a review. A reviewed task that cannot be read is reported as such
 * rather than hidden, so a reviewer never mistakes an unreadable implementation
 * for one without evidence. Shared by review_handoff_of and
 * review_handoff_evidence so both give a reviewer the same answer.
 */
export async function resolveReviewedTaskEvidence(
  tasksService: Pick<TasksService, "getTask">,
  reviewFor: string | undefined,
  project: string | undefined,
): Promise<Record<string, unknown> | undefined> {
  if (!reviewFor) return undefined;
  try {
    const reviewed = await tasksService.getTask(reviewFor, project);
    const reviewedCoverage = summarizeTaskEvidenceCoverage(reviewed.requiredEvidence, reviewed.evidence);
    return {
      evidence: reviewed.evidence,
      evidence_coverage: {
        missing_required_evidence: reviewedCoverage.missing,
        required_evidence: reviewed.requiredEvidence,
        satisfied_required_evidence: reviewedCoverage.satisfied,
      },
      status: reviewed.status,
      summary: reviewed.summary,
      task_id: reviewed.taskId,
    };
  } catch (error) {
    return {
      reason: errorMessage(error),
      task_id: reviewFor,
      unreadable: true,
    };
  }
}
