import type { TasksService } from "../tasks/service.js";
import type { WorkersService } from "../workers/service.js";
import { resolveReviewedTaskEvidence } from "./review-handoff-evidence.js";

interface ReviewHandoffInput {
  readonly project?: string;
  readonly taskId: string;
}

export class FrontDoorReviewHandoffService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly workersService: WorkersService,
  ) {}

  async handoffOf(input: ReviewHandoffInput): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const teamState = await this.tasksService.getTaskTeamState(
      {
        project: input.project,
        taskId: input.taskId,
      },
      this.workersService,
    );
    // For a review task, also hand the reviewer the implementation it judges:
    // the review's own evidence is empty until its verdict (see
    // resolveReviewedTaskEvidence).
    const reviewedTask = await resolveReviewedTaskEvidence(this.tasksService, task.reviewFor, input.project);

    return {
      front_door_action: "review_handoff_of",
      phase: task.phase ?? null,
      project: task.project,
      review_handoff: {
        blockers: teamState.lifecycleReadiness.blockers.map((blocker) => ({
          category: blocker.category,
          ...(blocker.missingEvidence ? { missing_evidence: blocker.missingEvidence } : {}),
          reason: blocker.reason,
          ...(blocker.relatedTaskId ? { related_task_id: blocker.relatedTaskId } : {}),
        })),
        decision_ref: task.decisionRef ?? null,
        depends_on: task.dependsOn,
        evidence: task.evidence,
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
        required_evidence: task.requiredEvidence,
        review_for: task.reviewFor ?? null,
        rework_of: task.reworkOf ?? null,
        ...(reviewedTask ? { reviewed_task: reviewedTask } : {}),
      },
      status: task.status,
      summary: task.summary,
      task_id: task.taskId,
    };
  }
}
