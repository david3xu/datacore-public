import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { FrontDoorActionHelpersService } from "./action-helpers.js";
import type { FrontDoorShapeTaskService } from "./shape-task.js";
import { isPastRunnableLane } from "../tasks/task-lifecycle-guards.js";
import { readFrontDoorAction } from "./action-parsing.js";
import { readNextActionShape } from "./next-action-shape.js";
import type { TasksService } from "../tasks/service.js";

interface PrepareExecutionTransitionInput {
  readonly content?: string;
  readonly project?: string;
  readonly requestedAssignedTo?: string;
  readonly source: string;
  readonly taskId: string;
}

export class FrontDoorExecutionFlowService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly shapeTaskService: FrontDoorShapeTaskService,
    private readonly actionHelpersService: FrontDoorActionHelpersService,
  ) {}

  async prepareExecutionTransition(
    input: PrepareExecutionTransitionInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const shape = await this.shapeTaskService.shapeTaskForExecution({
      project: input.project,
      taskId: input.taskId,
    });

    const { recommendedNextAction } = readNextActionShape(shape);
    const nextActionName = readFrontDoorAction(recommendedNextAction);

    // A task past the runnable lane cannot be claimed by anything: the
    // Coordinator poller reads only {created, assigned, rework}. Refuse BEFORE
    // waking, rather than waking and explaining afterwards.
    //
    // shape_ready and the recommended action are both computed without reference
    // to the lane, so on 2026-08-28 this helper was called on a completed task,
    // returned top-level blocked:false / shape_ready:true / ready:true /
    // workflow_failure_summary:null, and issued a wake it could not be acted on.
    // wake_worker did annotate the result with task_past_runnable_lane, but two
    // levels down, invisible to a caller reading top-level fields -- and the
    // action had already been taken and written to the permanent record. A
    // helper documented to act "only when Runtime says the next step is valid"
    // must not fire an action it can already tell is void.
    if (isPastRunnableLane(task.status)) {
      return {
        blocked: true,
        front_door_action: "prepare_execution_transition",
        project: task.project,
        recommended_next_action: recommendedNextAction,
        shape_ready: shape.shape_ready === true,
        shape_snapshot: shape,
        task_id: task.taskId,
        workflow_failure_summary: {
          category: "lifecycle_blocked",
          code: "task_past_runnable_lane",
          detail:
            `Task ${task.taskId} is ${task.status}. The Coordinator poller claims only created, `
            + "assigned, and rework, so no wake issued here could be acted on. No action was taken.",
          next_step:
            "Create a new task with rework_of set to this task id "
            + "(create_task_from_planning_ledger accepts rework_of) rather than waking this one. A "
            + "task past the runnable lane cannot return to it.",
          owner: "runtime",
          summary: "Blocked by lifecycle state: the task cannot be claimed by any worker.",
        },
      };
    }

    if (shape.shape_ready !== true || nextActionName !== "wake_worker") {
      return {
        blocked: true,
        front_door_action: "prepare_execution_transition",
        project: task.project,
        recommended_next_action: recommendedNextAction,
        shape_ready: shape.shape_ready === true,
        shape_snapshot: shape,
        task_id: task.taskId,
        workflow_failure_summary: shape.workflow_failure_summary ?? null,
      };
    }

    const continueResult = await this.actionHelpersService.continueTask(
      {
        content: input.content,
        project: input.project,
        requestedAssignedTo: input.requestedAssignedTo,
        source: input.source,
        taskId: input.taskId,
      },
      identity,
    );

    return {
      blocked: false,
      continue_result: continueResult,
      front_door_action: "prepare_execution_transition",
      project: task.project,
      recommended_next_action: recommendedNextAction,
      shape_ready: true,
      shape_snapshot: shape,
      task_id: task.taskId,
      workflow_failure_summary: shape.workflow_failure_summary ?? null,
    };
  }
}
