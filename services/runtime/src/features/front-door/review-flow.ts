import { readFrontDoorAction } from "./action-parsing.js";
import { TASK_PHASE } from "@datacore/lifecycle-vocabulary";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { FrontDoorActionsService } from "./actions.js";
import type { FrontDoorNextActionService } from "./next-action.js";
import type { FrontDoorReviewHandoffService } from "./review-handoff.js";
import type { TasksService } from "../tasks/service.js";
import { isJsonObject } from "@datacore/runtime-contracts/json";

interface PrepareReviewFlowInput {
  readonly project?: string;
  readonly requestedReviewer?: string;
  readonly source: string;
  readonly taskId: string;
}

function hasAllowedAction(payload: Record<string, unknown>, action: string): boolean {
  const allowed = payload.allowed_actions;
  if (!Array.isArray(allowed)) {
    return false;
  }
  return allowed.some((entry) => {
    if (typeof entry === "string") {
      return entry === action;
    }
    if (isJsonObject(entry)) {
      return entry.action === action;
    }
    return false;
  });
}

function readActor(value: unknown): string | undefined {
  if (!isJsonObject(value)) return undefined;
  const record = value;
  if (record.kind !== "reviewer") {
    return undefined;
  }
  const agentId = record.agent_id;
  if (typeof agentId !== "string") {
    return undefined;
  }
  const normalized = agentId.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export class FrontDoorReviewFlowService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly nextActionService: FrontDoorNextActionService,
    private readonly reviewHandoffService: FrontDoorReviewHandoffService,
    private readonly actionsService: FrontDoorActionsService,
  ) {}

  async prepareReviewFlow(
    input: PrepareReviewFlowInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const task = await this.tasksService.getTask(input.taskId, input.project);
    const nextAction = await this.nextActionService.nextActionOf({
      project: input.project,
      taskId: input.taskId,
    });

    if (input.requestedReviewer) {
      const recommendedActor = readActor(nextAction.recommended_next_actor);
      if (recommendedActor && recommendedActor !== input.requestedReviewer) {
        return {
          action_taken: "none",
          front_door_action: "prepare_review_flow",
          project: task.project,
          ready_for_review: false,
          recommended_next_action: nextAction.recommended_next_action ?? null,
          review_handoff: null,
          task_id: task.taskId,
          workflow_failure_summary: {
            category: "routing_blocked",
            code: "requested_reviewer_mismatch",
            detail: `Requested reviewer \"${input.requestedReviewer}\" does not match the currently recommended reviewer \"${recommendedActor}\".`,
            next_step: "Use the recommended reviewer or reassign the task before preparing review flow.",
            owner: "runtime",
            summary: "Blocked by reviewer selection: the requested reviewer does not match the current Runtime recommendation.",
          },
        };
      }
    }

    const nextActionName = readFrontDoorAction(nextAction.recommended_next_action);
    const isExistingReviewContext =
      task.phase === TASK_PHASE.review || task.reviewFor !== undefined || nextActionName === "record_review_verdict";

    if (isExistingReviewContext) {
      const handoff = await this.reviewHandoffService.handoffOf({
        project: input.project,
        taskId: input.taskId,
      });

      return {
        action_taken: "reuse_existing_review_context",
        front_door_action: "prepare_review_flow",
        project: task.project,
        ready_for_review: true,
        recommended_next_action:
          nextAction.recommended_next_action ?? {
            action: "record_review_verdict",
            reason: "Review context already exists and should be continued.",
          },
        review_handoff: handoff.review_handoff ?? null,
        task_id: task.taskId,
        workflow_failure_summary: nextAction.workflow_failure_summary ?? null,
      };
    }

    // `allowed_actions` and the recommended action are the authoritative gate:
    // nextActionOf derives both from lifecycle_readiness, so `send_to_review`
    // only appears once Runtime agrees a review task can be created.
    const reviewAllowed = nextActionName === "send_to_review"
      || hasAllowedAction(nextAction, "send_to_review");

    // workflow_failure_summary is deliberately NOT part of this condition.
    //
    // It used to be (`!reviewAllowed || nextAction.workflow_failure_summary`),
    // which made the creation path below unreachable in the most ordinary case.
    // A task created at research phase is escalated immediately by Coordinator
    // with a route_not_found summary, because no executor profile covers
    // research. That summary persists in the read model after the task advances
    // to implementation and completes, so by the time review is genuinely ready
    // the task still carries a stale routing failure from a phase it left long
    // ago. The guard then returned action_taken: "none" and
    // ready_for_review: false while, in the same payload, recommending
    // send_to_review because implementation evidence was complete.
    //
    // The category error was treating a dispatch diagnostic as a review gate. A
    // routing failure describes why the implementation task could not be handed
    // to a worker; it says nothing about whether a review task can be created.
    // The Coordinator-side ReviewAutoDispatcher never had this bug precisely
    // because it consults lifecycleReadiness rather than this summary, which is
    // why review tasks appeared when the dispatcher was enabled and never
    // appeared from this call.
    //
    // The summary is still reported below, unchanged, as diagnostics.
    if (!reviewAllowed) {
      return {
        action_taken: "none",
        front_door_action: "prepare_review_flow",
        project: task.project,
        ready_for_review: false,
        recommended_next_action: nextAction.recommended_next_action ?? null,
        review_handoff: null,
        task_id: task.taskId,
        workflow_failure_summary: nextAction.workflow_failure_summary ?? null,
      };
    }

    const handoffAction = await this.actionsService.sendToReview(
      {
        project: input.project,
        requestedReviewer: input.requestedReviewer,
        source: input.source,
        taskId: input.taskId,
      },
      identity,
    );
    const reviewTaskId = typeof handoffAction.review_task_id === "string"
      ? handoffAction.review_task_id
      : input.taskId;

    const handoff = await this.reviewHandoffService.handoffOf({
      project: input.project,
      taskId: reviewTaskId,
    });

    return {
      action_taken: "send_to_review",
      front_door_action: "prepare_review_flow",
      project: task.project,
      ready_for_review: true,
      recommended_next_action: {
        action: "record_review_verdict",
        reason: "Review work is ready for an explicit Runtime review verdict.",
      },
      review_handoff: handoff.review_handoff ?? null,
      task_id: reviewTaskId,
      // Reported rather than suppressed. A stale or unrelated dispatch failure on
      // the implementation task does not stop review creation, but the operator
      // still needs to see it. action_taken and ready_for_review above are what
      // report the outcome of this call.
      workflow_failure_summary: nextAction.workflow_failure_summary ?? null,
    };
  }
}
