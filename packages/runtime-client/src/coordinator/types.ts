import type { TaskPhase, TaskStatus } from "@datacore/lifecycle-vocabulary";
import type { RuntimeWorkerSession } from "@datacore/runtime-contracts";

export type {
  RuntimeTaskClaim,
  RuntimeTaskTeamState,
  RuntimeWorkerSession,
} from "@datacore/runtime-contracts";

export interface RuntimeTaskEvent {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly event_id: string;
  readonly source: string;
  readonly status: TaskStatus;
  readonly timestamp: string;
  readonly type: string;
}

export interface RuntimeTask {
  readonly assigned_to?: string;
  readonly created_at: string;
  readonly event_count: number;
  readonly events: readonly RuntimeTaskEvent[];
  readonly phase?: TaskPhase;
  readonly project: string;
  readonly review_for?: string;
  readonly rework_of?: string;
  readonly status: TaskStatus;
  readonly summary: string;
  readonly task_id: string;
  readonly task_type?: string;
  readonly updated_at: string;
}

export interface RuntimeEventEnvelope {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly eventId: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}

export interface RuntimeMemoryCompressionLatestBriefing {
  readonly eventId: string;
  readonly source: string;
  readonly summaryOfEventCount: number;
  readonly summaryOfEventIds: readonly string[];
  readonly timestamp: string;
}

export interface RuntimeMemoryCompressionCandidate {
  readonly candidateId: string;
  readonly compressionRecommended: boolean;
  readonly eventCount: number;
  readonly eventIds: readonly string[];
  readonly filters: {
    readonly memoryKind?: string;
    readonly originSessionId?: string;
    readonly phase?: string;
    readonly redactionState?: string;
    readonly source?: string;
    readonly taskId?: string;
    readonly type?: string;
  };
  readonly latestBriefing: RuntimeMemoryCompressionLatestBriefing | null;
  readonly latestSourceTimestamp: string | null;
  readonly reason:
    | "no_source_events"
    | "no_linked_briefing"
    | "new_events_since_latest_briefing"
    | "fresh";
  readonly uncompressedEventCount: number;
  readonly uncompressedEventIds: readonly string[];
}

export interface RuntimeMemoryCompressionCandidates {
  readonly candidates: readonly RuntimeMemoryCompressionCandidate[];
  readonly count: number;
  readonly project: string;
  readonly sourceEventCount: number;
}

export interface ClaimTaskInput {
  readonly leaseSeconds?: number;
  readonly project: string;
  readonly taskId: string;
}

/**
 * Publish this Coordinator's executor capability projection to Runtime
 * (ADR 0026). Deliberately has no `project` field: the projection is a
 * per-Coordinator assertion and its capability entries carry project matchers
 * internally, so project is not a dimension of the request. The publishing
 * identity is taken from the authenticated token by Runtime, not sent here.
 */
export interface PublishExecutorCapabilityProjectionInput {
  readonly projection: unknown;
}

export interface PublishedExecutorCapabilityProjection {
  readonly capabilityCount: number;
  readonly coordinatorAgentId: string;
  readonly projectionVersion: number;
  readonly storedAt: string;
}

export interface ReleaseTaskClaimInput {
  readonly leaseId: string;
  readonly project: string;
  readonly taskId: string;
}

export interface GetTaskTeamStateInput {
  readonly project: string;
  readonly taskId: string;
}

export interface UpdateTaskInput {
  readonly assignedTo?: string;
  readonly forwardedAgentId?: string;
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly project: string;
  readonly source: string;
  readonly status: TaskStatus;
  readonly taskId: string;
  readonly taskType?: string;
}

export interface AppendEventInput {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly forwardedAgentId?: string;
  readonly project: string;
  readonly source: string;
  readonly type: string;
}

export interface ListEventsInput {
  readonly limit?: number;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly type?: string;
  readonly until?: string;
}

export interface ListWorkerSessionsInput {
  readonly limit?: number;
  readonly ownerAgent?: string;
  readonly project?: string;
  readonly state?: RuntimeWorkerSession["state"];
  readonly taskId?: string;
  readonly tool?: string;
}

export interface ListTasksInput {
  readonly assignedTo?: string;
  readonly limit?: number;
  readonly project?: string;
  readonly status?: string;
  readonly taskId?: string;
  readonly taskType?: string;
}

export interface StartTaskInput {
  readonly assignedTo?: string;
  readonly context?: Record<string, unknown>;
  readonly project: string;
  readonly source: string;
  readonly status?: TaskStatus;
  readonly summary: string;
  readonly taskId: string;
  readonly taskType?: string;
}

export interface WarmStartInput {
  readonly agent: string;
  readonly project?: string;
  readonly limit?: number;
  readonly budgetTokens?: number;
  readonly taskId?: string;
}

/**
 * Subset of the warm-start response Coordinator currently consumes. The
 * runtime response is richer (see `warm-start-response.json`); this
 * interface intentionally narrows to the fields Coordinator needs for
 * dispatch wiring (ADR 0022 Phase B) so the client surface stays
 * forward-compatible — new fields can land in the response schema
 * without changing this consumer type.
 */
export interface WarmStartTaskBrief {
  readonly task_id: string;
  readonly project: string;
  readonly summary: string;
  readonly brief_event_id: string;
  readonly assembled_at: string;
}

export interface WarmStartResponse {
  readonly agent: string;
  readonly project: string;
  readonly assembled_at: string;
  readonly preamble: string;
  readonly task_brief?: WarmStartTaskBrief | null;
}

export interface ListMemoryCompressionCandidatesInput {
  readonly limit?: number;
  readonly memoryKind?: string;
  readonly originSessionId?: string;
  readonly phase?: string;
  readonly project?: string;
  readonly redactionState?: string;
  readonly source?: string;
  readonly taskId?: string;
  readonly type?: string;
}
