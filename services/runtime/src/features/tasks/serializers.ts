import type { StoredEvent } from "../../platform/events/envelope.js";
import type {
  TaskActionRequestResult,
  TaskClaim,
  TaskReviewReconciliationResult,
  TaskReviewVerdictResult,
  TaskTeamState,
  TasksResponse,
  TaskView,
} from "./types.js";
import type { WorkerView } from "../workers/service.js";
import { toWorkspaceIntentContext } from "@datacore/lifecycle-vocabulary";

export type ApiResponseMode = "compact" | "full" | "minimal";

function toApiTaskHistoryEvent(event: TaskView["events"][number]): Record<string, unknown> {
  return {
    content: event.content,
    context: event.context,
    event_id: event.eventId,
    source: event.source,
    status: event.status,
    timestamp: event.timestamp,
    type: event.type,
  };
}

function toApiTaskView(task: TaskView): Record<string, unknown> {
  return {
    assigned_to: task.assignedTo,
    created_at: task.createdAt,
    decision_ref: task.decisionRef,
    depends_on: task.dependsOn,
    evidence: task.evidence,
    event_count: task.eventCount,
    events: task.events.map(toApiTaskHistoryEvent),
    latest_review_verdict: task.latestReviewVerdict
      ? {
          content: task.latestReviewVerdict.content,
          evidence: task.latestReviewVerdict.evidence,
          event_id: task.latestReviewVerdict.eventId,
          source: task.latestReviewVerdict.source,
          timestamp: task.latestReviewVerdict.timestamp,
          verdict: task.latestReviewVerdict.verdict,
        }
      : null,
    phase: task.phase,
    project: task.project,
    parent_task_id: task.parentTaskId,
    required_evidence: task.requiredEvidence,
    review_for: task.reviewFor,
    rework_of: task.reworkOf,
    status: task.status,
    summary: task.summary,
    task_id: task.taskId,
    task_type: task.taskType,
    updated_at: task.updatedAt,
    workspace_intent: task.workspaceIntent ? toWorkspaceIntentContext(task.workspaceIntent) : null,
  };
}

export function toApiTasksResponse(response: TasksResponse): Record<string, unknown> {
  return {
    count: response.count,
    project: response.project,
    status_filter: response.statusFilter,
    tasks: response.tasks.map(toApiTaskView),
    total_tasks: response.totalTasks,
  };
}

export function toApiTaskActionResponse(
  result: TaskActionRequestResult,
): Record<string, unknown> {
  return {
    accepted_action: result.acceptedAction,
    current_assigned_to: result.currentAssignedTo ?? null,
    current_status: result.currentStatus,
    event: toApiTaskEventEnvelope(result.event),
    requested_assigned_to: result.requestedAssignedTo ?? null,
    task_id: result.taskId,
  };
}

export function toApiTaskReviewVerdictResponse(
  result: TaskReviewVerdictResult,
): Record<string, unknown> {
  return {
    accepted_verdict: result.acceptedVerdict,
    current_status: result.currentStatus,
    event: toApiTaskEventEnvelope(result.event),
    review_for: result.reviewFor,
    task_id: result.taskId,
    terminal_event: result.terminalEvent
      ? toApiTaskEventEnvelope(result.terminalEvent)
      : null,
    terminal_status: result.terminalStatus ?? null,
  };
}

export function toApiTaskReviewReconciliationResponse(
  result: TaskReviewReconciliationResult,
): Record<string, unknown> {
  return {
    action: result.action,
    event: result.event ? toApiTaskEventEnvelope(result.event) : null,
    latest_review_verdict: result.latestReviewVerdict
      ? {
          content: result.latestReviewVerdict.content,
          evidence: result.latestReviewVerdict.evidence,
          event_id: result.latestReviewVerdict.eventId,
          source: result.latestReviewVerdict.source,
          timestamp: result.latestReviewVerdict.timestamp,
          verdict: result.latestReviewVerdict.verdict,
        }
      : null,
    reason: result.reason,
    review_for: result.reviewFor ?? null,
    status_after: result.statusAfter,
    status_before: result.statusBefore,
    task_id: result.taskId,
  };
}

export function toApiTaskEventEnvelope(event: StoredEvent): Record<string, unknown> {
  return {
    content: event.content,
    context: event.context,
    event_id: event.eventId,
    project: event.project,
    source: event.source,
    timestamp: event.timestamp,
    type: event.type,
  };
}

export function toApiMinimalTaskEventEnvelope(event: StoredEvent): Record<string, unknown> {
  return {
    event_id: event.eventId,
    project: event.project,
    source: event.source,
    timestamp: event.timestamp,
    type: event.type,
  };
}

export function toApiTaskClaim(claim: TaskClaim): Record<string, unknown> {
  return {
    claimed_at: claim.claimedAt,
    claimant_agent_id: claim.claimantAgentId,
    expires_at: claim.expiresAt,
    lease_id: claim.leaseId,
    project: claim.project,
    released_at: claim.releasedAt ?? null,
    task_id: claim.taskId,
    task_type: claim.taskType ?? null,
    work_kind: "task",
  };
}

function toApiWorkerFull(worker: WorkerView): Record<string, unknown> {
  return {
    agent_id: worker.agentId,
    ...(worker.cli ? { cli: worker.cli } : {}),
    ...(worker.lastHeartbeatAt ? { last_heartbeat_at: worker.lastHeartbeatAt } : {}),
    ...(worker.launcher ? { launcher: worker.launcher } : {}),
    live: worker.live,
    ...(worker.liveSessionStartedAt
      ? { live_session_started_at: worker.liveSessionStartedAt }
      : {}),
    liveness_reason: worker.livenessReason,
    liveness_state: worker.livenessState,
    ...(worker.modelAlias ? { model_alias: worker.modelAlias } : {}),
    registered: worker.registered,
    ...(worker.staleAfterSeconds ? { stale_after_seconds: worker.staleAfterSeconds } : {}),
  };
}

function toApiWorkerCompact(worker: WorkerView): Record<string, unknown> {
  return {
    agent_id: worker.agentId,
    ...(worker.cli ? { cli: worker.cli } : {}),
    live: worker.live,
    liveness_state: worker.livenessState,
    ...(worker.modelAlias ? { model_alias: worker.modelAlias } : {}),
  };
}

export function toApiWorkers(
  workers: readonly WorkerView[],
  mode: ApiResponseMode = "full",
): readonly Record<string, unknown>[] {
  return workers.map((worker) =>
    mode === "full" ? toApiWorkerFull(worker) : toApiWorkerCompact(worker),
  );
}

export function toApiWorkerSummary(workers: readonly WorkerView[]): Record<string, unknown> {
  const byLivenessState: Record<string, number> = {};
  let liveCount = 0;
  let registeredCount = 0;
  for (const worker of workers) {
    if (worker.live) {
      liveCount += 1;
    }
    if (worker.registered) {
      registeredCount += 1;
    }
    byLivenessState[worker.livenessState] = (byLivenessState[worker.livenessState] ?? 0) + 1;
  }
  return {
    by_liveness_state: byLivenessState,
    live_count: liveCount,
    registered_count: registeredCount,
    total: workers.length,
  };
}

export function toApiTaskTeamState(
  state: TaskTeamState,
  mode: ApiResponseMode = "full",
): Record<string, unknown> {
  return {
    current_assigned_to: state.currentAssignedTo ?? null,
    eligible_workers: toApiWorkers(state.eligibleWorkers, mode),
    ...(mode !== "full"
      ? { eligible_workers_summary: toApiWorkerSummary(state.eligibleWorkers) }
      : {}),
    // Emitted in every mode, including compact. Without it an unreadable
    // presence file is indistinguishable from an idle fleet: every worker comes
    // back not_live and the summary reports live_count 0, which reads as
    // authoritative. Callers that gate on liveness need to know the read failed.
    // Unconditional by design: a field whose purpose is to distinguish silent
    // absence from a confident negative must not itself be silently omittable.
    worker_presence_source: {
      ...(state.workerPresenceSource.error
        ? { error: state.workerPresenceSource.error }
        : {}),
      status: state.workerPresenceSource.status,
    },
    lifecycle_readiness: {
      blockers: state.lifecycleReadiness.blockers.map((blocker) => ({
        category: blocker.category,
        ...(blocker.escalationReason ? { escalation_reason: blocker.escalationReason } : {}),
        ...(blocker.missingEvidence ? { missing_evidence: blocker.missingEvidence } : {}),
        reason: blocker.reason,
        ...(blocker.relatedTaskId ? { related_task_id: blocker.relatedTaskId } : {}),
      })),
      ready: state.lifecycleReadiness.ready,
      summary: state.lifecycleReadiness.summary,
    },
    latest_action_request: state.latestActionRequest
      ? {
          action: state.latestActionRequest.action,
          event_id: state.latestActionRequest.eventId,
          requested_assigned_to: state.latestActionRequest.requestedAssignedTo ?? null,
          source: state.latestActionRequest.source,
          timestamp: state.latestActionRequest.timestamp,
        }
      : null,
    latest_review_verdict: state.latestReviewVerdict
      ? {
          content: state.latestReviewVerdict.content,
          evidence: state.latestReviewVerdict.evidence,
          event_id: state.latestReviewVerdict.eventId,
          source: state.latestReviewVerdict.source,
          timestamp: state.latestReviewVerdict.timestamp,
          verdict: state.latestReviewVerdict.verdict,
        }
      : null,
    lease: state.lease ? toApiTaskClaim(state.lease) : null,
    phase: state.phase ?? null,
    project: state.project,
    review_for: state.reviewFor ?? null,
    rework_of: state.reworkOf ?? null,
    status: state.status,
    summary: state.summary,
    task_id: state.taskId,
    task_type: state.taskType ?? null,
    workspace_intent: state.workspaceIntent ? toWorkspaceIntentContext(state.workspaceIntent) : null,
    wake_readiness: {
      blocked_agent_id: state.wakeReadiness.blockedAgentId ?? null,
      reason: state.wakeReadiness.reason,
      state: state.wakeReadiness.state,
    },
  };
}
