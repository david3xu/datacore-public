// Recommend the next actor and action from the current task lifecycle state.
import {
  isFrontDoorOwnedTaskPhase,
  REVIEW_VERDICT,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_PHASE,
  TASK_STATUS,
} from "@datacore/lifecycle-vocabulary";

import type { TaskReviewVerdictView, TaskTeamState } from "../tasks/types.js";
import {
  hasActiveLinkedReviewTask,
  type LinkedReviewState,
} from "./linked-review.js";

type NextActorKind = "front_door" | "reviewer" | "worker";

type NextActionName =
  | "capture_lesson"
  | "close_task"
  | "record_review_verdict"
  | "resolve_blocker"
  | "send_to_review"
  | "update_task"
  | "wake_worker";

export interface ActionDescriptor {
  readonly action: NextActionName;
  readonly reason: string;
}

export interface NextActorDescriptor {
  readonly agentId?: string;
  readonly kind: NextActorKind;
}

export function isReviewHandoffReady(state: TaskTeamState): boolean {
  return (state.phase === TASK_PHASE.implementation || state.phase === TASK_PHASE.rework)
    && state.status === TASK_STATUS.completed
    && state.lifecycleReadiness.ready;
}

export function isTerminalClose(state: TaskTeamState): boolean {
  return state.phase === TASK_PHASE.close && state.status === TASK_STATUS.completed;
}

export function isApprovedReviewReady(
  state: TaskTeamState,
  latestReviewVerdict?: TaskReviewVerdictView,
): boolean {
  return isReviewHandoffReady(state) && latestReviewVerdict?.verdict === REVIEW_VERDICT.approved;
}

export function approvedReviewReason(
  linkedReviewState: LinkedReviewState,
  includeCloseStep: boolean,
): string {
  const reviewTaskId = linkedReviewState.reviewTask?.taskId;
  const reviewOutcome = reviewTaskId
    ? `Linked review task ${reviewTaskId} recorded an approved verdict.`
    : "A linked review recorded an approved verdict.";
  return includeCloseStep ? `${reviewOutcome} Close handoff can proceed.` : reviewOutcome;
}

export function buildRecommendedNextActor(
  state: TaskTeamState,
): NextActorDescriptor {
  if (isReviewHandoffReady(state)) {
    return { kind: "front_door" };
  }

  // Front-door-owned phases are operator-side work and must not recommend a
  // worker that Coordinator will never dispatch.
  if (isFrontDoorOwnedTaskPhase(state.phase)) {
    return { kind: "front_door" };
  }

  if (state.lifecycleReadiness.ready && state.wakeReadiness.state === "ready") {
    // Prefer a worker declaring this phase; workers without declared phases
    // remain usable as a fallback.
    const phase = state.phase;
    const phaseDeclaringWorker = phase === undefined
      ? undefined
      : state.eligibleWorkers.find(
          (worker) => worker.phases.length > 0 && worker.phases.includes(phase),
        );
    return {
      agentId: state.currentAssignedTo
        ?? phaseDeclaringWorker?.agentId
        ?? state.eligibleWorkers[0]?.agentId,
      kind: state.phase === TASK_PHASE.review ? "reviewer" : "worker",
    };
  }

  if (state.phase === TASK_PHASE.review) {
    return {
      agentId: state.currentAssignedTo,
      kind: state.currentAssignedTo ? "reviewer" : "front_door",
    };
  }

  if (state.lifecycleReadiness.ready) {
    return {
      agentId: state.currentAssignedTo,
      kind: state.currentAssignedTo ? "worker" : "front_door",
    };
  }

  return { kind: "front_door" };
}

export function buildRecommendedNextAction(
  state: TaskTeamState,
  linkedReviewState: LinkedReviewState,
): ActionDescriptor {
  if (isTerminalClose(state)) {
    return { action: "update_task", reason: "Task is already completed." };
  }

  const blockerCategories = new Set(
    state.lifecycleReadiness.blockers.map((blocker) => blocker.category),
  );

  if (state.phase === TASK_PHASE.close && state.lifecycleReadiness.ready) {
    return {
      action: "close_task",
      reason: "Close-phase requirements are satisfied and the task can be completed.",
    };
  }

  if (state.wakeReadiness.state === "leased") {
    return { action: "update_task", reason: state.wakeReadiness.reason };
  }

  if (blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingWorkspaceIntent)) {
    return {
      action: "resolve_blocker",
      reason: "Ask the human for the new repository target path and GitHub repository before dispatching file-writing work.",
    };
  }

  if (blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.unsafeWorkspaceTarget)) {
    return {
      action: "resolve_blocker",
      reason: "Choose a target repository path outside forbidden control-plane paths before dispatching file-writing work.",
    };
  }

  if (blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingDecisionReadiness)) {
    return {
      action: "resolve_blocker",
      reason: "Record or link the required decision/design readiness before implementation can proceed.",
    };
  }

  if (blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.taskBlocked) || blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.activeRework)) {
    return {
      action: "resolve_blocker",
      reason:
        "resolve_blocker names a condition a person must clear, not an MCP tool -- there is no "
        + `call that performs it. ${state.lifecycleReadiness.summary}`,
    };
  }

  if (blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict)) {
    return {
      action: "record_review_verdict",
      reason: "Review cannot advance until an explicit Runtime review verdict is recorded.",
    };
  }

  if (blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingLessonCapture)) {
    return {
      action: "capture_lesson",
      reason: "Close-phase work needs a linked lesson before it can complete.",
    };
  }

  if (blockerCategories.has(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence)) {
    return {
      action: "update_task",
      reason: "Add the missing required evidence before close can proceed.",
    };
  }

  if (isApprovedReviewReady(state, linkedReviewState.latestReviewVerdict)) {
    return {
      action: "close_task",
      reason: approvedReviewReason(linkedReviewState, true),
    };
  }

  if (isReviewHandoffReady(state) && hasActiveLinkedReviewTask(linkedReviewState)) {
    return {
      action: "record_review_verdict",
      reason: "A linked review task is already active and needs an explicit review verdict.",
    };
  }

  if (isReviewHandoffReady(state) && linkedReviewState.latestReviewVerdict === undefined) {
    return {
      action: "send_to_review",
      reason: "Implementation evidence is complete; create and hand off the review task.",
    };
  }

  if (state.lifecycleReadiness.ready && state.wakeReadiness.state === "ready") {
    return {
      action: "wake_worker",
      reason: "Task is lifecycle-ready and an eligible worker is available.",
    };
  }

  if (state.phase === TASK_PHASE.review) {
    return {
      action: "record_review_verdict",
      reason: "Review-phase work should end with an explicit review verdict.",
    };
  }

  return { action: "update_task", reason: state.lifecycleReadiness.summary };
}
