import { isPastRunnableLane } from "../tasks/task-lifecycle-guards.js";
import { REVIEW_VERDICT, TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import { readFrontDoorAction } from "./action-parsing.js";
import { readNextActionShape } from "./next-action-shape.js";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { FrontDoorExecutionFlowService } from "./execution-flow.js";
import type { FrontDoorReviewHandoffService } from "./review-handoff.js";
import type { TasksService } from "../tasks/service.js";

interface ResumeReworkFlowInput {
  readonly content?: string;
  readonly project?: string;
  readonly requestedAssignedTo?: string;
  readonly source: string;
  readonly taskId: string;
}

export class FrontDoorReworkFlowService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly reviewHandoffService: FrontDoorReviewHandoffService,
    private readonly executionFlowService: FrontDoorExecutionFlowService,
  ) {}

  async resumeReworkFlow(
    input: ResumeReworkFlowInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const handoff = await this.reviewHandoffService.handoffOf({
      project: input.project,
      taskId: input.taskId,
    });

    const reviewHandoff = isJsonObject(handoff.review_handoff)
      ? handoff.review_handoff
      : null;
    const latestReviewVerdict = isJsonObject(reviewHandoff?.latest_review_verdict)
      ? reviewHandoff.latest_review_verdict
      : null;
    const verdict = latestReviewVerdict?.verdict;
    const reworkIsActive =
      task.reworkOf !== undefined
      || verdict === REVIEW_VERDICT.reworkRequested
      || task.status === TASK_STATUS.blocked;

    // A rework REASON is not a rework VEHICLE. `blocked` counts as active above
    // because a blocker is a legitimate trigger for rework -- but a blocked task
    // is past the runnable lane, so the execution transition below can only ever
    // refuse it. Reporting `rework_active: true` and then failing with
    // task_past_runnable_lane told the caller a loop was open that nothing could
    // act on, and pointed them at `resolve_blocker`, which does not help:
    // clearing the blocker leaves the status past the lane either way.
    //
    // Answer honestly instead. The vehicle for reworking a task in this state is
    // a NEW task carrying rework_of, and that is what the caller is told.
    if (reworkIsActive && isPastRunnableLane(task.status)) {
      return {
        blocked: true,
        front_door_action: "resume_rework_flow",
        project: task.project,
        recommended_next_action: {
          action: "create_task_from_planning_ledger",
          rework_of: task.taskId,
        },
        review_handoff: reviewHandoff,
        rework_active: true,
        rework_ready: false,
        rework_source_task_id: task.reworkOf ?? null,
        task_id: task.taskId,
        workflow_failure_summary: {
          category: "lifecycle_blocked",
          code: "rework_requires_new_task",
          detail:
            `This task is ${task.status}, which is past the runnable lane, so it cannot be `
            + "dispatched again no matter what else changes about it. Clearing the blocker does "
            + "not return it: the Coordinator claims only created, assigned and rework.",
          next_step:
            "Create a NEW task with rework_of set to this task id "
            + "(create_task_from_planning_ledger accepts rework_of). This task stays as it is, as "
            + "the record of why the rework exists.",
          owner: "front_door",
          summary:
            `Blocked by lifecycle state: a ${task.status} task is reworked by forking a new task, `
            + "not by resuming this one.",
        },
      };
    }

    if (!reworkIsActive) {
      return {
        blocked: true,
        front_door_action: "resume_rework_flow",
        project: task.project,
        recommended_next_action: null,
        review_handoff: reviewHandoff,
        rework_active: false,
        rework_ready: false,
        rework_source_task_id: task.reworkOf ?? null,
        task_id: task.taskId,
        workflow_failure_summary: {
          category: "lifecycle_blocked",
          code: "rework_not_active",
          detail:
            "The task is not currently in an active rework loop. A rework_requested verdict is "
            + "recorded on the review task, not on the task it reviewed, so it does not by itself "
            + "open a rework loop here.",
          next_step:
            "A rework is a NEW task, not a reopened one: create a task with rework_of set to this "
            + "task id (create_task_from_planning_ledger accepts rework_of). A task that has "
            + "reached in_progress, completed, blocked or failed cannot return to the runnable "
            + "lane, so waking or updating this one will not dispatch.",
          owner: "runtime",
          summary: "Blocked by lifecycle state: there is no active rework flow to resume.",
        },
      };
    }

    const execution = await this.executionFlowService.prepareExecutionTransition(
      {
        content: input.content,
        project: input.project,
        requestedAssignedTo: input.requestedAssignedTo,
        source: input.source,
        taskId: input.taskId,
      },
      identity,
    );

    const { recommendedNextAction } = readNextActionShape(execution);
    const actionName = readFrontDoorAction(recommendedNextAction);

    return {
      blocked: execution.blocked === true,
      execution_transition: execution,
      front_door_action: "resume_rework_flow",
      project: task.project,
      recommended_next_action: recommendedNextAction,
      review_handoff: reviewHandoff,
      rework_active: true,
      rework_ready: execution.blocked !== true && actionName === "wake_worker",
      rework_source_task_id: task.reworkOf ?? null,
      task_id: task.taskId,
      workflow_failure_summary: execution.workflow_failure_summary ?? null,
    };
  }
}
