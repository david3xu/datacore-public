import { isJsonObject } from "@datacore/runtime-contracts/json";
import {
  REVIEW_VERDICT,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_STATUS,
} from "@datacore/lifecycle-vocabulary";

import { readNextActionShape } from "./next-action-shape.js";
import type { FrontDoorNextActionService } from "./next-action.js";
import type { TasksService } from "../tasks/service.js";
import { latestReviewVerdictForTask } from "./linked-review.js";

interface PrepareCloseTransitionInput {
  readonly project?: string;
  readonly taskId: string;
}

export class FrontDoorCloseFlowService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly nextActionService: FrontDoorNextActionService,
  ) {}

  async prepareCloseTransition(
    input: PrepareCloseTransitionInput,
  ): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const latestReviewVerdict = await latestReviewVerdictForTask({
      task,
      tasksService: this.tasksService,
    });
    if (task.status === TASK_STATUS.completed && latestReviewVerdict?.verdict !== REVIEW_VERDICT.approved) {
      return {
        close_ready_reason: "Task is already completed.",
        close_transition_state: "completed",
        front_door_action: "prepare_close_transition",
        missing_close_requirements: [],
        project: task.project,
        ready_for_close: false,
        recommended_next_action: null,
        task_id: task.taskId,
        workflow_failure_summary: null,
      };
    }

    const nextAction = await this.nextActionService.nextActionOf({
      project: input.project,
      taskId: input.taskId,
    });

    const { blockers, recommendedNextAction } = readNextActionShape(nextAction);

    const missingCloseRequirements: string[] = [];
    for (const blocker of blockers) {
      if (!isJsonObject(blocker)) continue;
      const category = blocker.category;
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence) {
        missingCloseRequirements.push("required evidence");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.missingLessonCapture) {
        missingCloseRequirements.push("linked lesson capture");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict) {
        missingCloseRequirements.push("explicit review verdict");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.activeRework) {
        missingCloseRequirements.push("resolved rework state");
      }
      if (category === TASK_LIFECYCLE_BLOCKER_CATEGORY.taskBlocked) {
        missingCloseRequirements.push("blocked task resolution");
      }
    }

    const readyForClose =
      missingCloseRequirements.length === 0
      && recommendedNextAction?.action === "close_task"
      && nextAction.workflow_failure_summary === null;

    return {
      close_ready_reason: readyForClose
        ? "Close-phase requirements are satisfied and the task can be completed."
        : missingCloseRequirements.length > 0
          ? `Missing close requirements: ${[...new Set(missingCloseRequirements)].join(", ")}`
          : "Close transition is not currently ready.",
      close_transition_state: readyForClose ? "ready" : "blocked",
      front_door_action: "prepare_close_transition",
      missing_close_requirements: [...new Set(missingCloseRequirements)],
      project: task.project,
      ready_for_close: readyForClose,
      recommended_next_action: recommendedNextAction,
      task_id: task.taskId,
      workflow_failure_summary: nextAction.workflow_failure_summary ?? null,
    };
  }
}
