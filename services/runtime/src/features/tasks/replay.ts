import {
  readWorkspaceIntent,
  readOptionalString,
  readOptionalStringArray,
  WORKSPACE_INTENT_CONTEXT_KEY,
} from "@datacore/lifecycle-vocabulary";
import { isTaskScopedWorkflowEventType } from "@datacore/runtime-contracts/event-schemas";

import type { StoredEvent } from "../../platform/events/envelope.js";
import { readReviewVerdict, readTaskAction, readTaskId, readTaskPhase, resolveEventStatus, resolveEventStatusForFold } from "./parsing.js";
import type {
  AggregatingTask,
  LatestTaskActionRequest,
  TaskClaim,
  TaskReviewVerdictView,
  TaskView,
} from "./types.js";

function createTaskAggregateKey(project: string, taskId: string): string {
  return `${project}\u0000${taskId}`;
}

function mapTaskView(task: AggregatingTask): TaskView {
  return {
    assignedTo: task.assignedTo,
    createdAt: task.createdAt,
    decisionRef: task.decisionRef,
    dependsOn: [...task.dependsOn],
    evidence: [...task.evidence],
    eventCount: task.events.length,
    events: [...task.events],
    latestReviewVerdict: task.latestReviewVerdict
      ? {
          ...task.latestReviewVerdict,
          evidence: [...task.latestReviewVerdict.evidence],
        }
      : undefined,
    phase: task.phase,
    project: task.project,
    parentTaskId: task.parentTaskId,
    requiredEvidence: [...task.requiredEvidence],
    reviewFor: task.reviewFor,
    reworkOf: task.reworkOf,
    status: task.status,
    summary: task.summary,
    taskId: task.taskId,
    taskType: task.taskType,
    updatedAt: task.updatedAt,
    workspaceIntent: task.workspaceIntent,
  };
}

export function mapTaskClaim(lease: {
  readonly claimedAt: string;
  readonly claimantAgentId: string;
  readonly expiresAt: string;
  readonly leaseId: string;
  readonly project: string;
  readonly releasedAt?: string;
  readonly taskId: string;
  readonly taskType?: string;
}): TaskClaim {
  return { ...lease };
}

export function latestTaskActionRequest(
  events: readonly StoredEvent[],
): LatestTaskActionRequest | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event || event.type !== "task_action_request") {
      continue;
    }

    const action = readTaskAction(event.context?.action);
    if (!action) {
      continue;
    }

    return {
      action,
      eventId: event.eventId,
      requestedAssignedTo: readOptionalString(event.context?.requested_assigned_to),
      source: event.source,
      timestamp: event.timestamp,
    };
  }

  return undefined;
}

export function latestTaskReviewVerdict(
  events: readonly StoredEvent[],
): TaskReviewVerdictView | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event || event.type !== "task_review_verdict") {
      continue;
    }

    const verdict = readReviewVerdict(event.context?.review_verdict);
    if (!verdict) {
      continue;
    }

    return {
      content: event.content,
      evidence: [...readOptionalStringArray(event.context?.evidence)],
      eventId: event.eventId,
      source: event.source,
      timestamp: event.timestamp,
      verdict,
    };
  }

  return undefined;
}

export function replayTaskViews(events: readonly StoredEvent[]): readonly TaskView[] {
  const tasks = new Map<string, AggregatingTask>();

  for (const event of events) {
    const isTaskEvent = event.type.startsWith("task_");
    const taskId = readTaskId(event.context);
    if (!taskId) {
      continue;
    }

    const eventStatus = resolveEventStatus(event);
    const assignedTo = readOptionalString(event.context?.assigned_to);
    const decisionRef = readOptionalString(event.context?.decision_ref);
    const dependsOn = readOptionalStringArray(event.context?.depends_on);
    const evidence = readOptionalStringArray(event.context?.evidence);
    const latestReviewVerdictValue = readReviewVerdict(event.context?.review_verdict);
    const phase = readTaskPhase(event.context?.phase);
    const parentTaskId = readOptionalString(event.context?.parent_task_id);
    const requiredEvidence = readOptionalStringArray(event.context?.required_evidence);
    const reviewFor = readOptionalString(event.context?.review_for);
    const reworkOf = readOptionalString(event.context?.rework_of);
    const taskType = readOptionalString(event.context?.task_type);
    const workspaceIntent = readWorkspaceIntent(event.context?.[WORKSPACE_INTENT_CONTEXT_KEY]);
    const summary =
      readOptionalString(event.context?.summary) ??
      readOptionalString(event.content) ??
      "Task";

    const taskKey = createTaskAggregateKey(event.project, taskId);
    const existing = tasks.get(taskKey);
    if (!existing && !isTaskEvent) {
      continue;
    }

    if (!existing) {
      tasks.set(taskKey, {
        assignedTo,
        createdAt: event.timestamp,
        decisionRef,
        dependsOn: [...dependsOn],
        evidence: new Set(evidence),
        events: [
          {
            content: event.content,
            context: event.context,
            eventId: event.eventId,
            source: event.source,
            status: eventStatus,
            timestamp: event.timestamp,
            type: event.type,
          },
        ],
        latestReviewVerdict: latestReviewVerdictValue
          ? {
              content: event.content,
              evidence: [...evidence],
              eventId: event.eventId,
              source: event.source,
              timestamp: event.timestamp,
              verdict: latestReviewVerdictValue,
            }
          : undefined,
        phase,
        project: event.project,
        parentTaskId,
        requiredEvidence: [...requiredEvidence],
        reviewFor,
        reworkOf,
        status: eventStatus,
        summary,
        taskId,
        taskType,
        updatedAt: event.timestamp,
        workspaceIntent,
      });
      continue;
    }

    const historyEvent = {
      content: event.content,
      context: event.context,
      eventId: event.eventId,
      source: event.source,
      status: eventStatus,
      timestamp: event.timestamp,
      type: event.type,
    };
    if (!isTaskScopedWorkflowEventType(event.type)) {
      continue;
    }
    existing.events.push(historyEvent);
    if (!isTaskEvent) {
      continue;
    }

    // A status-less task_update asserts nothing about lifecycle position, so it
    // must not overwrite the status the task already has. See
    // resolveEventStatusForFold: folding the in_progress default in anyway
    // silently un-blocked a blocked task and stranded it outside every recovery
    // path -- and the update in question was the documented fix for its blocker.
    const foldedStatus = resolveEventStatusForFold(event, existing.status);
    if (foldedStatus !== undefined) {
      existing.status = foldedStatus;
    }
    existing.updatedAt = event.timestamp;
    if (assignedTo) {
      existing.assignedTo = assignedTo;
    }
    if (decisionRef) {
      existing.decisionRef = decisionRef;
    }
    if (dependsOn.length > 0) {
      existing.dependsOn = [...dependsOn];
    }
    for (const entry of evidence) {
      existing.evidence.add(entry);
    }
    if (latestReviewVerdictValue) {
      existing.latestReviewVerdict = {
        content: event.content,
        evidence: [...evidence],
        eventId: event.eventId,
        source: event.source,
        timestamp: event.timestamp,
        verdict: latestReviewVerdictValue,
      };
    }
    if (phase) {
      existing.phase = phase;
    }
    if (parentTaskId) {
      existing.parentTaskId = parentTaskId;
    }
    if (requiredEvidence.length > 0) {
      existing.requiredEvidence = [...requiredEvidence];
    }
    if (reviewFor) {
      existing.reviewFor = reviewFor;
    }
    if (reworkOf) {
      existing.reworkOf = reworkOf;
    }
    if (taskType) {
      existing.taskType = taskType;
    }
    if (workspaceIntent) {
      existing.workspaceIntent = workspaceIntent;
    }
  }

  return [...tasks.values()]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map(mapTaskView);
}
