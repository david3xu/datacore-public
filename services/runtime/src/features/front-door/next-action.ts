// Build and serialize Front Door's task next-action response.
import {
  toApiTaskTeamState,
} from "../tasks/serializers.js";
import type { TasksService } from "../tasks/service.js";
import type {
  TaskTeamState,
  TaskView,
} from "../tasks/types.js";
import type { WorkersService } from "../workers/service.js";
import type { WorkflowFailureSummaryService } from "./workflow-failure.js";
import {
  buildAllowedActions,
  buildDisallowedActions,
} from "./next-action-availability.js";
import {
  buildRecommendedNextAction,
  buildRecommendedNextActor,
  isTerminalClose,
  type ActionDescriptor,
  type NextActorDescriptor,
} from "./next-action-policy.js";
import {
  type LinkedReviewState,
  linkedReviewStateForTask,
} from "./linked-review.js";

interface FrontDoorNextActionInput {
  readonly project?: string;
  readonly taskId: string;
}

interface FrontDoorNextActionView {
  readonly allowedActions: readonly ActionDescriptor[];
  readonly currentAssignedTo?: string;
  readonly disallowedActions: readonly ActionDescriptor[];
  readonly lifecycleReadiness: Record<string, unknown>;
  readonly phase?: string;
  readonly project: string;
  readonly recommendedNextAction: ActionDescriptor;
  readonly recommendedNextActor: NextActorDescriptor;
  readonly status: string;
  readonly summary: string;
  readonly taskId: string;
  readonly wakeReadiness: Record<string, unknown>;
  readonly workflowFailureSummary?: Record<string, unknown> | null;
}

function toApiActionDescriptor(descriptor: ActionDescriptor): Record<string, unknown> {
  return {
    action: descriptor.action,
    reason: descriptor.reason,
  };
}

function toApiNextActorDescriptor(descriptor: NextActorDescriptor): Record<string, unknown> {
  return {
    ...(descriptor.agentId ? { agent_id: descriptor.agentId } : {}),
    kind: descriptor.kind,
  };
}

function toApiFrontDoorNextActionView(
  view: FrontDoorNextActionView,
): Record<string, unknown> {
  return {
    allowed_actions: view.allowedActions.map(toApiActionDescriptor),
    current_assigned_to: view.currentAssignedTo ?? null,
    disallowed_actions: view.disallowedActions.map(toApiActionDescriptor),
    front_door_action: "front_door_next_action_of",
    lifecycle_readiness: view.lifecycleReadiness,
    phase: view.phase ?? null,
    project: view.project,
    recommended_next_action: toApiActionDescriptor(view.recommendedNextAction),
    recommended_next_actor: toApiNextActorDescriptor(view.recommendedNextActor),
    status: view.status,
    summary: view.summary,
    task_id: view.taskId,
    wake_readiness: view.wakeReadiness,
    workflow_failure_summary: view.workflowFailureSummary ?? null,
  };
}

function buildView(
  task: TaskView,
  state: TaskTeamState,
  workflowFailureSummary?: Record<string, unknown> | null,
  linkedReviewState: LinkedReviewState = {},
): FrontDoorNextActionView {
  const apiTaskTeamState = toApiTaskTeamState(state);
  const lifecycleReadiness = apiTaskTeamState.lifecycle_readiness as Record<string, unknown>;
  const wakeReadiness = apiTaskTeamState.wake_readiness as Record<string, unknown>;
  const allowedActions = buildAllowedActions(state, linkedReviewState);

  return {
    allowedActions,
    currentAssignedTo: state.currentAssignedTo,
    disallowedActions: buildDisallowedActions(state, allowedActions),
    lifecycleReadiness,
    phase: task.phase,
    project: task.project,
    recommendedNextAction: buildRecommendedNextAction(state, linkedReviewState),
    recommendedNextActor: buildRecommendedNextActor(state),
    status: task.status,
    summary: task.summary,
    taskId: task.taskId,
    wakeReadiness,
    workflowFailureSummary,
  };
}

export class FrontDoorNextActionService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly workersService: WorkersService,
    private readonly workflowFailureSummaryService?: WorkflowFailureSummaryService,
  ) {}

  async nextActionOf(input: FrontDoorNextActionInput): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const teamState = await this.tasksService.getTaskTeamState(
      {
        project: input.project,
        taskId: input.taskId,
      },
      this.workersService,
    );
    const workflowFailureSummary = this.workflowFailureSummaryService && !isTerminalClose(teamState)
      ? await this.workflowFailureSummaryService.summarize({
          lifecycleBlockers: teamState.lifecycleReadiness.blockers,
          project: input.project,
          taskId: input.taskId,
        })
      : null;
    const linkedReviewState = await linkedReviewStateForTask({
      task,
      tasksService: this.tasksService,
    });

    return toApiFrontDoorNextActionView(
      buildView(task, teamState, workflowFailureSummary, linkedReviewState),
    );
  }
}
