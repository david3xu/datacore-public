import { ConfigurationError } from "../../platform/errors/index.js";
import type { EventContext, StoredEvent } from "../../platform/events/envelope.js";
import {
  findMissingRequiredTaskEvidence,
  listTaskEvidenceEntries,
  listTaskRequiredEvidence,
} from "@datacore/lifecycle-vocabulary";
import { type LifecycleStatus, type ReviewVerdict, type TaskAction, type TaskPhase, readLifecycleStatus, readReviewVerdict, readTaskAction, readTaskPhase } from "./parsing.js";

type StatusFilter = "active" | "completed" | "failed" | "rework" | "all";

interface TaskContextInput {
  readonly assignedTo?: string;
  readonly context?: EventContext;
  readonly phase?: string;
  readonly taskId: string;
  readonly taskType?: string;
}

export function normalizeStatusFilter(value: string | undefined): StatusFilter | LifecycleStatus {
  if (!value || !value.trim()) {
    return "active";
  }

  const normalized = value.trim();
  if (normalized === "active" || normalized === "all") {
    return normalized;
  }

  const lifecycleStatus = readLifecycleStatus(normalized);
  if (lifecycleStatus) {
    return lifecycleStatus;
  }

  throw new ConfigurationError(
    '"status" must be one of: active, completed, failed, rework, all, created, assigned, in_progress, blocked.',
    422,
    {
      parameter: "status",
      value,
    },
  );
}

function normalizeTaskPhaseInput(value: string): TaskPhase {
  const normalized = readTaskPhase(value);
  if (!normalized) {
    throw new ConfigurationError(
      '"phase" must be one of: research, design, decision, implementation, review, rework, close.',
      422,
      {
        parameter: "phase",
        value,
      },
    );
  }

  return normalized;
}

export function normalizeLifecycleStatusInput(value: string | undefined): LifecycleStatus {
  const normalized = readLifecycleStatus(value);
  if (!normalized) {
    throw new ConfigurationError(
      '"status" must be one of: created, assigned, in_progress, completed, blocked, failed, rework.',
      422,
      {
        parameter: "status",
        value,
      },
    );
  }

  return normalized;
}

export function normalizeTaskIdentifier(taskId: string): string {
  const normalized = taskId.trim();
  if (!normalized) {
    throw new ConfigurationError('"task_id" must be a non-empty string.', 422, {
      parameter: "task_id",
      value: taskId,
    });
  }
  return normalized;
}

export function normalizeLeaseIdentifier(leaseId: string): string {
  const normalized = leaseId.trim();
  if (!normalized) {
    throw new ConfigurationError('"lease_id" must be a non-empty string.', 422, {
      parameter: "lease_id",
      value: leaseId,
    });
  }
  return normalized;
}

export function normalizeTaskActionInput(value: string): TaskAction {
  const normalized = readTaskAction(value);
  if (!normalized) {
    throw new ConfigurationError(
      '"action" must be one of: continue, delegate, review, rework.',
      422,
      {
        parameter: "action",
        value,
      },
    );
  }

  return normalized;
}

export function normalizeReviewVerdictInput(value: string): ReviewVerdict {
  const normalized = readReviewVerdict(value);
  if (!normalized) {
    throw new ConfigurationError(
      '"verdict" must be one of: approved, rework_requested, escalated.',
      422,
      {
        parameter: "verdict",
        value,
      },
    );
  }

  return normalized;
}

export function defaultActionContent(
  action: TaskAction,
  requestedAssignedTo?: string,
): string {
  switch (action) {
    case "continue":
      return "Requested lifecycle action: continue.";
    case "delegate":
      return requestedAssignedTo
        ? `Requested lifecycle action: delegate to ${requestedAssignedTo}.`
        : "Requested lifecycle action: delegate.";
    case "review":
      return "Requested lifecycle action: send to review.";
    case "rework":
      return "Requested lifecycle action: send to rework.";
  }
}

export function buildTaskContext(
  input: TaskContextInput,
  status: LifecycleStatus,
  summaryOrContent: string,
): EventContext {
  const context: EventContext = {
    ...(input.context ?? {}),
    status,
    summary: summaryOrContent,
    task_id: input.taskId,
  };
  if (input.assignedTo !== undefined) context.assigned_to = input.assignedTo;
  if (input.phase !== undefined) context.phase = normalizeTaskPhaseInput(input.phase);
  if (input.taskType !== undefined) context.task_type = input.taskType;
  return context;
}

/**
 * Every evidence entry recorded on a task, in order, including duplicates
 * across events. findMissingRequiredEvidence collapses these into a set for
 * membership checking; substantiation needs the raw entries.
 */
export function listEvidenceEntries(
  events: readonly StoredEvent[],
  additionalContext?: EventContext,
): readonly string[] {
  return listTaskEvidenceEntries(events, additionalContext);
}

/** The evidence keys a task declared as required, for substantiation checks. */
export function listRequiredEvidence(events: readonly StoredEvent[]): readonly string[] {
  return listTaskRequiredEvidence(events);
}

export function findMissingRequiredEvidence(
  events: readonly StoredEvent[],
  additionalContext?: EventContext,
): readonly string[] {
  return findMissingRequiredTaskEvidence(events, additionalContext);
}
