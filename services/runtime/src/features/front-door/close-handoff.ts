import { summarizeTaskEvidenceCoverage } from "@datacore/lifecycle-vocabulary";

import type { FrontDoorCloseFlowService } from "./close-flow.js";
import type { TasksService } from "../tasks/service.js";
import { latestReviewVerdictForTask } from "./linked-review.js";

interface CloseHandoffInput {
  readonly project?: string;
  readonly taskId: string;
}

export class FrontDoorCloseHandoffService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly closeFlowService: FrontDoorCloseFlowService,
  ) {}

  async handoffOf(input: CloseHandoffInput): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const latestReviewVerdict = await latestReviewVerdictForTask({
      task,
      tasksService: this.tasksService,
    });
    const close = await this.closeFlowService.prepareCloseTransition({
      project: input.project,
      taskId: input.taskId,
    });

    const coverage = summarizeTaskEvidenceCoverage(task.requiredEvidence, task.evidence);

    return {
      front_door_action: "close_handoff_of",
      phase: task.phase ?? null,
      project: task.project,
      close_handoff: {
        evidence: task.evidence,
        evidence_coverage: {
          missing_required_evidence: coverage.missing,
          required_evidence: task.requiredEvidence,
          satisfied_required_evidence: coverage.satisfied,
        },
        latest_review_verdict: latestReviewVerdict
          ? {
              content: latestReviewVerdict.content,
              evidence: latestReviewVerdict.evidence,
              event_id: latestReviewVerdict.eventId,
              source: latestReviewVerdict.source,
              timestamp: latestReviewVerdict.timestamp,
              verdict: latestReviewVerdict.verdict,
            }
          : null,
        rework_of: task.reworkOf ?? null,
        review_for: task.reviewFor ?? null,
        close_ready: close.ready_for_close === true,
        close_transition_state:
          typeof close.close_transition_state === "string"
            ? close.close_transition_state
            : close.ready_for_close === true
              ? "ready"
              : "blocked",
        close_ready_reason:
          typeof close.close_ready_reason === "string"
            ? close.close_ready_reason
            : close.ready_for_close === true
              ? "Close-phase requirements are satisfied and the task can be completed."
              : Array.isArray(close.missing_close_requirements) && close.missing_close_requirements.length > 0
                ? `Missing close requirements: ${close.missing_close_requirements.join(", ")}`
                : "Close transition is not currently ready.",
        missing_close_requirements: Array.isArray(close.missing_close_requirements)
          ? close.missing_close_requirements
          : [],
        workflow_failure_summary: close.workflow_failure_summary ?? null,
      },
      status: task.status,
      summary: task.summary,
      task_id: task.taskId,
    };
  }
}
