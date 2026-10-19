import {
  IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE,
  isWorkspaceIntentRequiredTaskType,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_PHASE,
  WORKSPACE_INTENT_CONTEXT_KEY,
} from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import { readNextActionShape } from "./next-action-shape.js";
import type { FrontDoorNextActionService } from "./next-action.js";
import type { FrontDoorReviewHandoffService } from "./review-handoff.js";
import type { TasksService } from "../tasks/service.js";

interface ShapeTaskForExecutionInput {
  readonly project?: string;
  readonly taskId: string;
}

export class FrontDoorShapeTaskService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly nextActionService: FrontDoorNextActionService,
    private readonly reviewHandoffService: FrontDoorReviewHandoffService,
  ) {}

  async shapeTaskForExecution(
    input: ShapeTaskForExecutionInput,
  ): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const nextAction = await this.nextActionService.nextActionOf({
      project: input.project,
      taskId: input.taskId,
    });

    const { blockers, recommendedNextAction } = readNextActionShape(nextAction);

    const missingReadinessRequirements: string[] = [];
    for (const blocker of blockers) {
      if (!isJsonObject(blocker)) continue;
      const category = blocker.category;
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.missingWorkspaceIntent) {
        missingReadinessRequirements.push("workspace_intent with target repo path, GitHub repo, and forbidden paths");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.unsafeWorkspaceTarget) {
        missingReadinessRequirements.push("workspace_intent target outside forbidden control-plane paths");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.missingDecisionReadiness) {
        missingReadinessRequirements.push("decision_ref or linked design/decision task");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict) {
        missingReadinessRequirements.push("explicit review verdict");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence) {
        missingReadinessRequirements.push("required evidence");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.missingLessonCapture) {
        missingReadinessRequirements.push("linked lesson capture");
      }
    }

    const suggestedContextAdditions: string[] = [];
    const isScratchArtifact = task.workspaceIntent?.kind === "scratch_artifact";
      if (task.phase === TASK_PHASE.implementation && task.decisionRef === undefined) {
      suggestedContextAdditions.push("decision_ref");
    }
    if ((task.dependsOn?.length ?? 0) === 0 && task.phase === TASK_PHASE.implementation) {
      suggestedContextAdditions.push("depends_on");
    }
    if (
      !isScratchArtifact
      && (task.requiredEvidence?.length ?? 0) === 0
      && task.phase === TASK_PHASE.implementation
    ) {
      suggestedContextAdditions.push("required_evidence");
    }
    if (isWorkspaceIntentRequiredTaskType(task.taskType) && !task.workspaceIntent) {
      suggestedContextAdditions.push(WORKSPACE_INTENT_CONTEXT_KEY);
    }
    const suggestedRequiredEvidence =
      !isScratchArtifact
      && task.phase === TASK_PHASE.implementation
      && (task.requiredEvidence?.length ?? 0) === 0
        ? [...IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE]
        : [];

    const reviewHandoff =
      task.phase === TASK_PHASE.review || task.reviewFor || task.reworkOf
        ? await this.reviewHandoffService.handoffOf({
            project: input.project,
            taskId: input.taskId,
          })
        : null;

    return {
      front_door_action: "shape_task_for_execution",
      missing_readiness_requirements: [...new Set(missingReadinessRequirements)],
      phase: task.phase ?? null,
      project: task.project,
      recommended_next_action: recommendedNextAction,
      shape_ready: blockers.length === 0,
      suggested_context_additions: suggestedContextAdditions,
      suggested_required_evidence: suggestedRequiredEvidence,
      summary: task.summary,
      task_id: task.taskId,
      workspace_intent: task.workspaceIntent ?? null,
      workflow_failure_summary: nextAction.workflow_failure_summary ?? null,
      ...(reviewHandoff ? { review_handoff: reviewHandoff.review_handoff ?? null } : {}),
    };
  }
}
