import { readFrontDoorAction } from "./action-parsing.js";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { FrontDoorActionsService } from "./actions.js";
import type { FrontDoorNextActionService } from "./next-action.js";

interface ExplainTaskBlockersInput {
  readonly project?: string;
  readonly taskId: string;
}

interface ContinueTaskInput {
  readonly content?: string;
  readonly project?: string;
  readonly requestedAssignedTo?: string;
  readonly source: string;
  readonly taskId: string;
}

export class FrontDoorActionHelpersService {
  constructor(
    private readonly nextActionService: FrontDoorNextActionService,
    private readonly actionsService: FrontDoorActionsService,
  ) {}

  async explainTaskBlockers(input: ExplainTaskBlockersInput): Promise<Record<string, unknown>> {
    const nextAction = await this.nextActionService.nextActionOf({
      project: input.project,
      taskId: input.taskId,
    });

    return {
      front_door_action: "explain_task_blockers",
      recommended_next_action: nextAction.recommended_next_action ?? null,
      recommended_next_actor: nextAction.recommended_next_actor ?? null,
      task_id: nextAction.task_id ?? input.taskId,
      workflow_failure_summary: nextAction.workflow_failure_summary ?? null,
    };
  }

  async continueTask(
    input: ContinueTaskInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const nextAction = await this.nextActionService.nextActionOf({
      project: input.project,
      taskId: input.taskId,
    });
    const nextActionName = readFrontDoorAction(nextAction.recommended_next_action);

    if (nextActionName !== "wake_worker") {
      return {
        blocked: true,
        front_door_action: "continue_task",
        reason: isJsonObject(nextAction.recommended_next_action)
          ? nextAction.recommended_next_action.reason ?? null
          : null,
        task_id: nextAction.task_id ?? input.taskId,
        workflow_failure_summary: nextAction.workflow_failure_summary ?? null,
      };
    }

    const wakeResult = await this.actionsService.wakeWorker(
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
      front_door_action: "continue_task",
      next_action_snapshot: nextAction,
      task_id: input.taskId,
      wake_result: wakeResult,
      workflow_failure_summary: nextAction.workflow_failure_summary ?? null,
    };
  }
}
