import type { RuntimeTaskTeamState } from "@datacore/runtime-contracts/runtime-client-contracts";

// In-memory reference to the single task created by the current chat prompt.
// Only the current chat-linked task is tracked; this is not persisted.
export interface LinkedTaskRef {
  readonly taskId: string;
  readonly eventId: string;
  readonly project: string;
}

export interface LinkedTaskLease {
  readonly holder: string;
  readonly expiresAt: string;
}

export interface LinkedTaskWorkerLiveness {
  readonly liveCount: number;
  readonly totalCount: number;
}

export interface LinkedTaskReview {
  readonly verdict: string;
  readonly source: string;
  readonly timestamp: string;
}

export interface LinkedTaskAction {
  readonly action: string;
  readonly source: string;
  readonly timestamp: string;
}

export interface LinkedTaskLifecycle {
  readonly ready: boolean;
  readonly summary: string;
}

// UI-safe, read-only projection of one task's team state. The chat UI renders
// only these fields and never sees raw Runtime HTTP response shapes.
export interface LinkedTaskVisibility {
  readonly taskId: string;
  readonly project: string;
  readonly status: string;
  readonly phase?: string;
  readonly summary: string;
  readonly assignee?: string;
  readonly lease?: LinkedTaskLease;
  readonly workers: LinkedTaskWorkerLiveness;
  readonly lifecycle: LinkedTaskLifecycle;
  readonly latestReview?: LinkedTaskReview;
  readonly latestAction?: LinkedTaskAction;
}

// Typed result of a linked-task visibility fetch. Errors are explicit and
// visible; success-shaped empty data is never returned.
export type LinkedTaskOutcome =
  | { readonly kind: "ok"; readonly visibility: LinkedTaskVisibility }
  | { readonly kind: "missing-project" }
  | { readonly kind: "no-token" }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "unreachable"; readonly detail: string }
  | { readonly kind: "no-data" }
  | { readonly kind: "failed"; readonly detail: string };

// Pure projection from the published contract shape (already mapped to camelCase
// by mapRuntimeTaskTeamStateResponse) to the UI-safe view.
export function toLinkedTaskVisibility(team: RuntimeTaskTeamState): LinkedTaskVisibility {
  const liveCount = team.eligibleWorkers.reduce(
    (count, worker) => (worker.live ? count + 1 : count),
    0,
  );
  return {
    taskId: team.taskId,
    project: team.project,
    status: team.status,
    phase: team.phase,
    summary: team.summary,
    assignee: team.currentAssignedTo,
    lease: team.lease
      ? { holder: team.lease.claimantAgentId, expiresAt: team.lease.expiresAt }
      : undefined,
    workers: { liveCount, totalCount: team.eligibleWorkers.length },
    lifecycle: { ready: team.lifecycleReadiness.ready, summary: team.lifecycleReadiness.summary },
    latestReview: team.latestReviewVerdict
      ? {
          verdict: team.latestReviewVerdict.verdict,
          source: team.latestReviewVerdict.source,
          timestamp: team.latestReviewVerdict.timestamp,
        }
      : undefined,
    latestAction: team.latestActionRequest
      ? {
          action: team.latestActionRequest.action,
          source: team.latestActionRequest.source,
          timestamp: team.latestActionRequest.timestamp,
        }
      : undefined,
  };
}
