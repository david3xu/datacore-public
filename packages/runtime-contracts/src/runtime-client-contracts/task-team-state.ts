import type {
  ReviewVerdict,
  TaskAction,
  TaskLifecycleBlockerCategory,
  TaskPhase,
  TaskWakeReadinessState,
  WorkerLivenessState,
} from "@datacore/lifecycle-vocabulary";

import {
  mapRuntimeTaskClaimResponse,
  type RuntimeTaskClaim,
  type RuntimeTaskClaimResponse,
} from "./task-claim.ts";

export interface RuntimeTaskTeamWorkerResponse {
  readonly agent_id: string;
  readonly cli?: string | null;
  readonly last_heartbeat_at?: string | null;
  readonly launcher?: string | null;
  readonly live: boolean;
  readonly live_session_started_at?: string | null;
  readonly liveness_reason?: string | null;
  readonly liveness_state?: WorkerLivenessState | null;
  readonly model_alias?: string | null;
  readonly registered: boolean;
  readonly stale_after_seconds?: number | null;
}

export interface RuntimeLatestTaskActionResponse {
  readonly action: TaskAction;
  readonly event_id: string;
  readonly requested_assigned_to?: string | null;
  readonly source: string;
  readonly timestamp: string;
}

export interface RuntimeLatestReviewVerdictResponse {
  readonly content: string;
  readonly evidence: readonly string[];
  readonly event_id: string;
  readonly source: string;
  readonly timestamp: string;
  readonly verdict: ReviewVerdict;
}

export interface RuntimeTaskLifecycleReadinessBlockerResponse {
  readonly category: TaskLifecycleBlockerCategory;
  readonly escalation_reason?: string;
  readonly missing_evidence?: readonly string[];
  readonly reason: string;
  readonly related_task_id?: string;
}

export interface RuntimeTaskLifecycleReadinessResponse {
  readonly blockers: readonly RuntimeTaskLifecycleReadinessBlockerResponse[];
  readonly ready: boolean;
  readonly summary: string;
}

export interface RuntimeTaskTeamStateResponse {
  readonly current_assigned_to?: string | null;
  readonly eligible_workers: readonly RuntimeTaskTeamWorkerResponse[];
  readonly latest_action_request?: RuntimeLatestTaskActionResponse | null;
  readonly latest_review_verdict?: RuntimeLatestReviewVerdictResponse | null;
  readonly lease?: RuntimeTaskClaimResponse | null;
  readonly lifecycle_readiness: RuntimeTaskLifecycleReadinessResponse;
  readonly phase?: TaskPhase | null;
  readonly project: string;
  readonly review_for?: string | null;
  readonly rework_of?: string | null;
  readonly status: string;
  readonly summary: string;
  readonly task_id: string;
  readonly wake_readiness: {
    readonly blocked_agent_id?: string | null;
    readonly reason: string;
    readonly state: TaskWakeReadinessState;
  };
}

export interface RuntimeTaskTeamWorker {
  readonly agentId: string;
  readonly cli?: string;
  readonly lastHeartbeatAt?: string;
  readonly launcher?: string;
  readonly live: boolean;
  readonly liveSessionStartedAt?: string;
  readonly livenessReason?: string;
  readonly livenessState?: WorkerLivenessState;
  readonly modelAlias?: string;
  readonly registered: boolean;
  readonly staleAfterSeconds?: number;
}

export interface RuntimeLatestTaskAction {
  readonly action: TaskAction;
  readonly eventId: string;
  readonly requestedAssignedTo?: string;
  readonly source: string;
  readonly timestamp: string;
}

export interface RuntimeLatestReviewVerdict {
  readonly content: string;
  readonly evidence: readonly string[];
  readonly eventId: string;
  readonly source: string;
  readonly timestamp: string;
  readonly verdict: ReviewVerdict;
}

export interface RuntimeTaskLifecycleReadinessBlocker {
  readonly category: TaskLifecycleBlockerCategory;
  readonly escalationReason?: string;
  readonly missingEvidence?: readonly string[];
  readonly reason: string;
  readonly relatedTaskId?: string;
}

export interface RuntimeTaskLifecycleReadiness {
  readonly blockers: readonly RuntimeTaskLifecycleReadinessBlocker[];
  readonly ready: boolean;
  readonly summary: string;
}

export interface RuntimeTaskTeamState {
  readonly currentAssignedTo?: string;
  readonly eligibleWorkers: readonly RuntimeTaskTeamWorker[];
  readonly latestActionRequest?: RuntimeLatestTaskAction;
  readonly latestReviewVerdict?: RuntimeLatestReviewVerdict;
  readonly lease?: RuntimeTaskClaim;
  readonly lifecycleReadiness: RuntimeTaskLifecycleReadiness;
  readonly phase?: TaskPhase;
  readonly project: string;
  readonly reviewFor?: string;
  readonly reworkOf?: string;
  readonly status: string;
  readonly summary: string;
  readonly taskId: string;
  readonly wakeReadiness: {
    readonly blockedAgentId?: string;
    readonly reason: string;
    readonly state: TaskWakeReadinessState;
  };
}

export function mapRuntimeTaskTeamStateResponse(
  response: RuntimeTaskTeamStateResponse,
): RuntimeTaskTeamState {
  return {
    currentAssignedTo: response.current_assigned_to ?? undefined,
    eligibleWorkers: response.eligible_workers.map((worker) => ({
      agentId: worker.agent_id,
      cli: worker.cli ?? undefined,
      lastHeartbeatAt: worker.last_heartbeat_at ?? undefined,
      launcher: worker.launcher ?? undefined,
      live: worker.live,
      liveSessionStartedAt: worker.live_session_started_at ?? undefined,
      livenessReason: worker.liveness_reason ?? undefined,
      livenessState: worker.liveness_state ?? undefined,
      modelAlias: worker.model_alias ?? undefined,
      registered: worker.registered,
      staleAfterSeconds: worker.stale_after_seconds ?? undefined,
    })),
    latestActionRequest: response.latest_action_request
      ? {
          action: response.latest_action_request.action,
          eventId: response.latest_action_request.event_id,
          requestedAssignedTo:
            response.latest_action_request.requested_assigned_to ?? undefined,
          source: response.latest_action_request.source,
          timestamp: response.latest_action_request.timestamp,
        }
      : undefined,
    latestReviewVerdict: response.latest_review_verdict
      ? {
          content: response.latest_review_verdict.content,
          evidence: [...response.latest_review_verdict.evidence],
          eventId: response.latest_review_verdict.event_id,
          source: response.latest_review_verdict.source,
          timestamp: response.latest_review_verdict.timestamp,
          verdict: response.latest_review_verdict.verdict,
        }
      : undefined,
    lease: response.lease ? mapRuntimeTaskClaimResponse(response.lease) : undefined,
    lifecycleReadiness: {
      blockers: response.lifecycle_readiness.blockers.map((blocker) => ({
        category: blocker.category,
        escalationReason: blocker.escalation_reason ?? undefined,
        missingEvidence: blocker.missing_evidence
          ? [...blocker.missing_evidence]
          : undefined,
        reason: blocker.reason,
        relatedTaskId: blocker.related_task_id ?? undefined,
      })),
      ready: response.lifecycle_readiness.ready,
      summary: response.lifecycle_readiness.summary,
    },
    phase: response.phase ?? undefined,
    project: response.project,
    reviewFor: response.review_for ?? undefined,
    reworkOf: response.rework_of ?? undefined,
    status: response.status,
    summary: response.summary,
    taskId: response.task_id,
    wakeReadiness: {
      blockedAgentId: response.wake_readiness.blocked_agent_id ?? undefined,
      reason: response.wake_readiness.reason,
      state: response.wake_readiness.state,
    },
  };
}
