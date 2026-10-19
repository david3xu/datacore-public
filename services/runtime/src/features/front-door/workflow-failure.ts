import { TASK_LIFECYCLE_BLOCKER_CATEGORY } from "@datacore/lifecycle-vocabulary";
import type { MemoryService } from "../memory/service.js";
import type { TaskLifecycleBlocker } from "../tasks/types.js";
import {
  findCoordinatorEscalationRationale,
  type CoordinatorEscalationRationale,
} from "./coordinator-escalation.js";

type WorkflowFailureOwner = "coordinator" | "gateway" | "runtime" | "worker";

type WorkflowFailureCategory =
  | "close_blocked"
  | "dispatch_preflight_failed"
  | "execution_failed"
  | "governance_blocked"
  | "lifecycle_blocked"
  | "review_blocked"
  | "routing_blocked";

interface WorkflowFailureSummary {
  readonly category: WorkflowFailureCategory;
  readonly code: string;
  readonly detail: string;
  readonly nextStep: string;
  readonly owner: WorkflowFailureOwner;
  readonly remediation?: object;
  readonly sourceEventType?: string;
  readonly summary: string;
}

function toApiWorkflowFailureSummary(
  summary: WorkflowFailureSummary,
): Record<string, unknown> {
  return {
    category: summary.category,
    code: summary.code,
    detail: summary.detail,
    next_step: summary.nextStep,
    owner: summary.owner,
    ...(summary.remediation ? { remediation: summary.remediation } : {}),
    ...(summary.sourceEventType ? { source_event_type: summary.sourceEventType } : {}),
    summary: summary.summary,
  };
}

function mapLifecycleBlocker(
  blocker: TaskLifecycleBlocker,
): WorkflowFailureSummary | undefined {
  switch (blocker.category) {
    case TASK_LIFECYCLE_BLOCKER_CATEGORY.missingDecisionReadiness:
      return {
        category: "lifecycle_blocked",
        code: blocker.category,
        detail: blocker.reason,
        nextStep: "Record or link the required design/decision readiness before implementation continues.",
        owner: "runtime",
        summary: "Blocked by lifecycle readiness: design or decision linkage is still missing.",
      };
    case TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence:
      return {
        category: "close_blocked",
        code: blocker.category,
        detail: blocker.reason,
        nextStep: "Add the missing required evidence entries before closing the task.",
        owner: "runtime",
        summary: "Blocked by close requirements: required evidence is still missing.",
      };
    case TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict:
      return {
        category: "review_blocked",
        code: blocker.category,
        detail: blocker.reason,
        nextStep: "Record an explicit Runtime review verdict for the review task.",
        owner: "runtime",
        summary: "Blocked by review follow-through: the review verdict is still missing.",
      };
    case TASK_LIFECYCLE_BLOCKER_CATEGORY.missingLessonCapture:
      return {
        category: "close_blocked",
        code: blocker.category,
        detail: blocker.reason,
        nextStep: "Capture a linked lesson event for this task before closing it.",
        owner: "runtime",
        summary: "Blocked by close requirements: lesson capture is still missing.",
      };
    case TASK_LIFECYCLE_BLOCKER_CATEGORY.activeRework:
      return {
        category: "review_blocked",
        code: blocker.category,
        detail: blocker.reason,
        nextStep: "Finish or resolve the active rework task before continuing the parent flow.",
        owner: "runtime",
        summary: "Blocked by review follow-through: an active rework task is still open.",
      };
    case TASK_LIFECYCLE_BLOCKER_CATEGORY.taskBlocked:
      return {
        category: "lifecycle_blocked",
        code: blocker.category,
        detail: blocker.reason,
        nextStep: "Resolve the current task blocker before asking Coordinator to continue work.",
        owner: "runtime",
        summary: "Blocked by task lifecycle state: the task itself is marked blocked.",
      };
    case TASK_LIFECYCLE_BLOCKER_CATEGORY.noEligibleWorker: {
      const assignedWorkerPhaseMismatch = blocker.reason.includes("does not advertise support for phase");
      const assignedWorkerUnregistered = blocker.reason.includes("is not registered in Datacore");
      const reviewIsolation = blocker.reason.includes("Review phase cannot target the same assignee");
      return {
        category: "routing_blocked",
        code: assignedWorkerPhaseMismatch
          ? "assigned_worker_phase_mismatch"
          : assignedWorkerUnregistered
            ? "assigned_worker_unregistered"
            : reviewIsolation
              ? "review_assignee_conflict"
              : blocker.category,
        detail: blocker.reason,
        nextStep: assignedWorkerPhaseMismatch
          ? "Reassign the task to a worker that advertises support for this phase, or update the worker registry."
          : assignedWorkerUnregistered
            ? "Assign the task to a registered worker or register the requested worker in Datacore."
            : reviewIsolation
              ? "Assign the review task to a different reviewer than the reviewed task's assignee."
              : "Assign a matching worker or fix the available worker/executor configuration.",
        owner: "runtime",
        summary: assignedWorkerPhaseMismatch
          ? "Blocked by phase/role mismatch: the assigned worker does not advertise support for this phase."
          : assignedWorkerUnregistered
            ? "Blocked by worker assignment: the assigned worker is not registered in Datacore."
            : reviewIsolation
              ? "Blocked by review/assignee mismatch: a review task cannot target the same assignee as the reviewed task."
              : "Blocked by worker availability: no eligible worker is currently available.",
      };
    }
    default:
      return undefined;
  }
}

function mapCoordinatorRationale(
  rationale: CoordinatorEscalationRationale,
): WorkflowFailureSummary | undefined {
  switch (rationale.code) {
    case "wake_readiness_blocked":
      return {
        category: "routing_blocked",
        code: rationale.code,
        detail: rationale.detail,
        nextStep: "Assign a matching worker or fix the worker/executor configuration for this phase.",
        owner: "coordinator",
        sourceEventType: rationale.sourceEventType,
        summary: "Blocked by Coordinator routing: work cannot be dispatched to an eligible worker.",
      };
    case "route_not_found":
      return {
        category: "routing_blocked",
        code: rationale.code,
        detail: rationale.detail,
        nextStep: "Change the assignee or add a matching executor profile for this task.",
        owner: "coordinator",
        ...(rationale.remediation ? { remediation: rationale.remediation } : {}),
        sourceEventType: rationale.sourceEventType,
        summary: "Blocked by Coordinator routing: no executor profile matches the task.",
      };
    case "route_ambiguous":
      return {
        category: "routing_blocked",
        code: rationale.code,
        detail: rationale.detail,
        nextStep: "Select a specific executor profile or narrow the matching executor profiles.",
        owner: "coordinator",
        ...(rationale.remediation ? { remediation: rationale.remediation } : {}),
        sourceEventType: rationale.sourceEventType,
        summary: "Blocked by Coordinator routing: multiple executor profiles match the task.",
      };
    case "dispatch_preflight_failed":
      return {
        category: "dispatch_preflight_failed",
        code: rationale.code,
        detail: rationale.detail,
        nextStep: "Resolve the Coordinator preflight failure before retrying dispatch.",
        owner: "coordinator",
        sourceEventType: rationale.sourceEventType,
        summary: "Blocked by Coordinator preflight: dispatch failed before worker execution could begin.",
      };
    default:
      return undefined;
  }
}

export class WorkflowFailureSummaryService {
  constructor(private readonly memoryService: MemoryService) {}

  async summarize(input: {
    readonly lifecycleBlockers: readonly TaskLifecycleBlocker[];
    readonly project?: string;
    readonly taskId: string;
  }): Promise<Record<string, unknown> | null> {
    for (const blocker of input.lifecycleBlockers) {
      const mapped = mapLifecycleBlocker(blocker);
      if (mapped) {
        return toApiWorkflowFailureSummary(mapped);
      }
    }

    const rationale = await findCoordinatorEscalationRationale(this.memoryService, {
      project: input.project,
      taskId: input.taskId,
    });
    if (!rationale) return null;

    const mapped = mapCoordinatorRationale(rationale);
    return mapped ? toApiWorkflowFailureSummary(mapped) : null;
  }
}
