// Project which next actions are permitted and explain unavailable actions.
import {
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_PHASE,
  TASK_STATUS,
} from "@datacore/lifecycle-vocabulary";
import type { TaskTeamState } from "../tasks/types.js";
import {
  hasActiveLinkedReviewTask,
  type LinkedReviewState,
} from "./linked-review.js";
import {
  approvedReviewReason,
  isApprovedReviewReady,
  isReviewHandoffReady,
  isTerminalClose,
  type ActionDescriptor,
} from "./next-action-policy.js";

export function buildAllowedActions(
  state: TaskTeamState,
  linkedReviewState: LinkedReviewState,
): ActionDescriptor[] {
  const allowed: ActionDescriptor[] = [
    {
      action: "update_task",
      reason: "Task can always accept additional progress, evidence, or status updates.",
    },
  ];

  if (isTerminalClose(state)) {
    return allowed;
  }

  if (state.lifecycleReadiness.ready && state.wakeReadiness.state === "ready") {
    allowed.push({
      action: "wake_worker",
      reason: "Task is ready for continued execution by an eligible worker.",
    });
  }

  if (state.phase === TASK_PHASE.review) {
    allowed.push({
      action: "record_review_verdict",
      reason: "Review-phase work can record an explicit verdict.",
    });
  }

  if (isApprovedReviewReady(state, linkedReviewState.latestReviewVerdict)) {
    allowed.push({
      action: "close_task",
      reason: approvedReviewReason(linkedReviewState, false),
    });
  }

  if (
    isReviewHandoffReady(state)
    && linkedReviewState.latestReviewVerdict === undefined
    && !hasActiveLinkedReviewTask(linkedReviewState)
  ) {
    allowed.push({
      action: "send_to_review",
      reason: "A review task can be created now that implementation evidence is complete.",
    });
  }

  if (state.phase === TASK_PHASE.close && state.lifecycleReadiness.ready) {
    allowed.push({
      action: "close_task",
      reason: "Close-phase requirements are satisfied.",
    });
  }

  const blockerCategories = new Set(
    state.lifecycleReadiness.blockers.map((blocker) => blocker.category),
  );
  if (blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingLessonCapture)) {
    allowed.push({
      action: "capture_lesson",
      reason: "Capture the required lesson so close can proceed.",
    });
  }

  return allowed;
}

export function buildDisallowedActions(
  state: TaskTeamState,
  allowedActions: readonly ActionDescriptor[],
): ActionDescriptor[] {
  const allowed = new Set(allowedActions.map((action) => action.action));
  const disallowed: ActionDescriptor[] = [];

  if (!allowed.has("wake_worker")) {
    disallowed.push({
      action: "wake_worker",
      reason: state.lifecycleReadiness.ready
        ? state.wakeReadiness.reason
        : state.lifecycleReadiness.summary,
    });
  }

  if (!allowed.has("send_to_review")) {
    disallowed.push({
      action: "send_to_review",
      reason: state.phase === TASK_PHASE.review
        ? "Review-phase tasks are already in review."
        : state.phase === TASK_PHASE.close
          ? "Close-phase tasks should complete or capture lessons, not re-enter review directly."
          : "Task is not currently in a state where review handoff is recommended.",
    });
  }

  if (!allowed.has("record_review_verdict")) {
    disallowed.push({
      action: "record_review_verdict",
      reason: state.phase === TASK_PHASE.review
        ? "Review verdict recording is blocked until current lifecycle blockers are resolved."
        : "Only review-phase tasks should record a review verdict.",
    });
  }

  if (!allowed.has("close_task")) {
    disallowed.push({
      action: "close_task",
      reason: state.phase === TASK_PHASE.close
        ? state.status === TASK_STATUS.completed
          ? "Task is already completed."
          : state.lifecycleReadiness.summary
        : "Task must reach close phase before it can be closed.",
    });
  }

  if (!allowed.has("capture_lesson")) {
    disallowed.push({
      action: "capture_lesson",
      reason: state.phase === TASK_PHASE.close
        ? "Lesson capture is only required when close-phase readiness says a lesson is missing."
        : "Lesson capture is primarily relevant to close-phase workflow.",
    });
  }

  return disallowed;
}
