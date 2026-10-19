import { isOneOf } from "./string-membership.ts";

export const TASK_PHASE = {
  research: "research",
  design: "design",
  decision: "decision",
  implementation: "implementation",
  review: "review",
  rework: "rework",
  close: "close",
} as const;

export const TASK_PHASES = Object.freeze(Object.values(TASK_PHASE));

export type TaskPhase = (typeof TASK_PHASES)[number];

export function isTaskPhase(value: string): value is TaskPhase {
  return isOneOf(value, TASK_PHASES);
}

/**
 * Lifecycle phases the front door owns rather than Coordinator.
 *
 * Coordinator dispatches work to CLI workers. Research, design, decision and
 * close are operator-side phases: the front door does that work itself, and no
 * executor profile is expected to exist for them. Coordinator previously had no
 * notion of this, so a task sitting in one of these phases was routed like any
 * other, failed to match a profile, and was escalated with route_not_found. The
 * first thing a fresh project showed was therefore a blocked task the operator
 * had done nothing wrong to cause.
 *
 * That escalation also had a second-order cost: the route_not_found summary it
 * wrote persisted in the read model after the task advanced, and
 * prepareReviewFlow used to bail on any workflow_failure_summary, so a stale
 * research-phase escalation silently blocked review handoff much later in the
 * same task's life.
 *
 * Membership here means "Coordinator should not escalate for this phase on the
 * grounds that no profile matched". It does NOT mean "never dispatchable": an
 * operator who registers a profile covering one of these phases gets normal
 * dispatch, because the skip is conditional on no profile declaring the phase.
 * Implementation, review and rework are deliberately absent, so a genuinely
 * misconfigured install still fails loudly for the phases that need workers.
 */
export const FRONT_DOOR_OWNED_TASK_PHASES = Object.freeze([
  TASK_PHASE.research,
  TASK_PHASE.design,
  TASK_PHASE.decision,
  TASK_PHASE.close,
] as const satisfies readonly TaskPhase[]);

export function isFrontDoorOwnedTaskPhase(value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  return isOneOf(value, FRONT_DOOR_OWNED_TASK_PHASES);
}

export const TASK_STATUS = {
  assigned: "assigned",
  blocked: "blocked",
  completed: "completed",
  created: "created",
  failed: "failed",
  inProgress: "in_progress",
  rework: "rework",
} as const;

export const TASK_STATUSES = Object.freeze(Object.values(TASK_STATUS));
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const RUNNABLE_TASK_STATUSES = Object.freeze([
  TASK_STATUS.created,
  TASK_STATUS.assigned,
  TASK_STATUS.rework,
] as const);

/** Statuses included by the task-history `status=active` filter. */
export const ACTIVE_TASK_STATUSES = Object.freeze([
  TASK_STATUS.created,
  TASK_STATUS.assigned,
  TASK_STATUS.inProgress,
  TASK_STATUS.blocked,
  TASK_STATUS.rework,
] as const);
export type ActiveTaskStatus = (typeof ACTIVE_TASK_STATUSES)[number];

export const IMPLEMENTATION_READY_TASK_STATUSES = Object.freeze([
  TASK_STATUS.created,
  TASK_STATUS.assigned,
  TASK_STATUS.inProgress,
  TASK_STATUS.rework,
] as const);

export const IMPLEMENTATION_LINK_TASK_PHASES = Object.freeze([
  TASK_PHASE.design,
  TASK_PHASE.decision,
] as const);

export function isTaskStatus(value: string): value is TaskStatus {
  return isOneOf(value, TASK_STATUSES);
}

export function isRunnableTaskStatus(status: TaskStatus): boolean {
  return isOneOf(status, RUNNABLE_TASK_STATUSES);
}

export function isActiveTaskStatus(value: string): value is ActiveTaskStatus {
  return isOneOf(value, ACTIVE_TASK_STATUSES);
}

export function isTaskStatusRegression(from: TaskStatus, to: TaskStatus): boolean {
  return !isRunnableTaskStatus(from) && isRunnableTaskStatus(to);
}

export const TASK_ACTION = {
  continue: "continue",
  delegate: "delegate",
  review: "review",
  rework: "rework",
} as const;

export const TASK_ACTIONS = Object.freeze(Object.values(TASK_ACTION));
export type TaskAction = (typeof TASK_ACTIONS)[number];

export function isTaskAction(value: string): value is TaskAction {
  return isOneOf(value, TASK_ACTIONS);
}

export const REVIEW_VERDICT = {
  approved: "approved",
  reworkRequested: "rework_requested",
  escalated: "escalated",
} as const;

export const REVIEW_VERDICTS = Object.freeze(Object.values(REVIEW_VERDICT));
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];

export function isReviewVerdict(value: string): value is ReviewVerdict {
  return isOneOf(value, REVIEW_VERDICTS);
}

export const DECISION_STATUS = {
  open: "open",
  provisional: "provisional",
  effective: "effective",
  superseded: "superseded",
} as const;

export const DECISION_STATUSES = Object.freeze(Object.values(DECISION_STATUS));
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export function isDecisionStatus(value: string): value is DecisionStatus {
  return isOneOf(value, DECISION_STATUSES);
}

export const TASK_LIFECYCLE_BLOCKER_CATEGORY = {
  activeRework: "active_rework",
  missingWorkspaceIntent: "missing_workspace_intent",
  missingDecisionReadiness: "missing_decision_readiness",
  missingLessonCapture: "missing_lesson_capture",
  missingRequiredEvidence: "missing_required_evidence",
  unsubstantiatedEvidence: "unsubstantiated_evidence",
  reworkIgnoredVerdict: "rework_ignored_verdict",
  missingReviewVerdict: "missing_review_verdict",
  noEligibleWorker: "no_eligible_worker",
  unsafeWorkspaceTarget: "unsafe_workspace_target",
  taskBlocked: "task_blocked",
} as const;

export const TASK_LIFECYCLE_BLOCKER_CATEGORIES = Object.freeze(
  Object.values(TASK_LIFECYCLE_BLOCKER_CATEGORY),
);

export type TaskLifecycleBlockerCategory =
  (typeof TASK_LIFECYCLE_BLOCKER_CATEGORIES)[number];

export function isTaskLifecycleBlockerCategory(
  value: string,
): value is TaskLifecycleBlockerCategory {
  return isOneOf(value, TASK_LIFECYCLE_BLOCKER_CATEGORIES);
}

export const FRONT_DOOR_RESOLVABLE_TASK_LIFECYCLE_BLOCKER_CATEGORIES = Object.freeze([
  TASK_LIFECYCLE_BLOCKER_CATEGORY.activeRework,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingWorkspaceIntent,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingDecisionReadiness,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingLessonCapture,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.unsafeWorkspaceTarget,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.taskBlocked,
] as const satisfies readonly TaskLifecycleBlockerCategory[]);

/**
 * Lifecycle blockers that mean a task must not be dispatched at all.
 *
 * Most blockers describe output the dispatched worker is itself expected to
 * produce -- a review verdict, a revised rework, a close-phase lesson -- so
 * lifecycle_readiness.ready is false for every such task until the worker has
 * run. Refusing dispatch on `ready` would therefore stall every review, rework
 * and close. Only these three state that the work cannot start: the runtime's
 * own reasons say "cannot start" / "cannot dispatch", and nothing a worker does
 * can satisfy them.
 */
const DISPATCH_PRECONDITION_BLOCKER_CATEGORIES = Object.freeze([
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingDecisionReadiness,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingWorkspaceIntent,
  TASK_LIFECYCLE_BLOCKER_CATEGORY.unsafeWorkspaceTarget,
] as const satisfies readonly TaskLifecycleBlockerCategory[]);

export function isDispatchPreconditionBlocker(category: string): boolean {
  return isOneOf(category, DISPATCH_PRECONDITION_BLOCKER_CATEGORIES);
}
