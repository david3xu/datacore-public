import type { AdapterHealth } from "../contract.js";
import type { EventContext, StoredEvent } from "../../platform/events/envelope.js";

export interface EventListFilters {
  readonly limit: number;
  readonly offset?: number;
  readonly order?: "asc" | "desc";
  readonly projects: readonly string[] | null;
  readonly since?: string;
  readonly source?: string;
  readonly type?: string;
  readonly until?: string;
}

export interface FactListFilters {
  readonly limit: number;
  readonly projects: readonly string[] | null;
  readonly query?: string;
  readonly tag?: string;
  readonly type?: string;
}

export interface TaskHistoryFilters {
  readonly assignedTo?: string;
  readonly limit: number;
  readonly projects: readonly string[] | null;
  readonly statusFilter: string;
  readonly taskId?: string;
  readonly taskType?: string;
}

export interface TaskHistoryScanResult {
  readonly events: readonly StoredEvent[];
  readonly totalTasks: number;
}

export interface ProjectedFact {
  readonly context?: EventContext;
  readonly factId: string;
  readonly project: string;
  readonly source: string;
  readonly sourceEventId: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly timestamp: string;
  readonly type: string;
}

export interface StoredAgentRecord {
  readonly agentId: string;
  readonly createdAt: string;
  /** Absent for tokens that never expire, including every token minted before expiry existed. */
  readonly expiresAt?: string;
  readonly revokedAt?: string;
  readonly scopes: readonly string[];
}

export interface StoredAgentCredential extends StoredAgentRecord {
  readonly digestVersion: number;
  readonly tokenDigest: string;
}

export interface CreateAgentRecordInput {
  readonly agentId: string;
  readonly digestVersion: number;
  readonly expiresAt?: string;
  readonly scopes: readonly string[];
  readonly tokenDigest: string;
}

export interface ClaimTaskLeaseInput {
  readonly claimantAgentId: string;
  readonly leaseId: string;
  readonly leaseSeconds: number;
  readonly project: string;
  readonly runnableStatuses: readonly string[];
  readonly taskId: string;
}

export interface ReleaseTaskLeaseInput {
  readonly claimantAgentId: string;
  readonly leaseId: string;
  readonly project: string;
  readonly taskId: string;
}

export interface TaskLeaseRecord {
  readonly claimedAt: string;
  readonly claimantAgentId: string;
  readonly expiresAt: string;
  readonly leaseId: string;
  readonly project: string;
  readonly releasedAt?: string;
  readonly taskId: string;
  readonly taskType?: string;
}

export interface PublishExecutorCapabilityProjectionInput {
  readonly capabilityCount: number;
  readonly contract: string;
  readonly coordinatorAgentId: string;
  readonly generatedAt: string;
  readonly projection: unknown;
}

export interface StoredExecutorCapabilityProjection {
  readonly capabilityCount: number;
  readonly contract: string;
  readonly coordinatorAgentId: string;
  readonly generatedAt: string;
  readonly projection: unknown;
  readonly projectionVersion: number;
  readonly storedAt: string;
}

/**
 * Worker fleet state kinds (ADR 0028). Constrained here rather than in the column
 * so an unknown kind is rejected at the API boundary, where the caller sees it.
 */
export const WORKER_FLEET_STATE_KINDS = [
  "presence",
  "project_workspaces",
  "registry",
] as const;

export type WorkerFleetStateKind = typeof WORKER_FLEET_STATE_KINDS[number];

export interface PublishWorkerFleetStateInput {
  readonly contract: string;
  readonly entryCount: number;
  readonly generatedAt: string;
  readonly kind: WorkerFleetStateKind;
  readonly payload: unknown;
  readonly publisherAgentId: string;
}

export interface StoredWorkerFleetState {
  readonly contract: string;
  readonly entryCount: number;
  readonly generatedAt: string;
  readonly kind: WorkerFleetStateKind;
  readonly payload: unknown;
  readonly publisherAgentId: string;
  readonly stateVersion: number;
  readonly storedAt: string;
}

export interface ClaimDispatchIntentInput {
  readonly claimantAgentId: string;
  readonly intentId: string;
  readonly leaseSeconds: number;
  readonly project: string;
}

export interface DispatchIntentClaimRecord {
  readonly claimantAgentId: string;
  readonly claimedAt: string;
  readonly expiresAt: string;
  readonly intentId: string;
  readonly project: string;
  readonly spawnAttemptedAt: string | null;
}

export interface StorageAdapter {
  init(): Promise<void>;
  append(event: StoredEvent): Promise<StoredEvent>;
  appendIdempotent?(event: StoredEvent): Promise<{
    readonly event: StoredEvent;
    readonly inserted: boolean;
  }>;
  listRecent(filters: EventListFilters): Promise<StoredEvent[]>;
  healthcheck(): Promise<AdapterHealth>;
  eventCount(): Promise<number | null>;
  projectedFactCount(): Promise<number | null>;
  listTaskHistory(filters: TaskHistoryFilters): Promise<TaskHistoryScanResult>;
  listFacts(filters: FactListFilters): Promise<ProjectedFact[]>;
  rebuildFactsProjection(): Promise<{ rebuilt: number }>;
  findActiveAgentById(agentId: string): Promise<StoredAgentRecord | null>;
  findActiveAgentByTokenDigest(tokenDigest: string): Promise<StoredAgentCredential | null>;
  createAgent(input: CreateAgentRecordInput): Promise<StoredAgentRecord>;
  revokeAgent(agentId: string): Promise<StoredAgentRecord | null>;
  listAgents(includeRevoked: boolean): Promise<readonly StoredAgentRecord[]>;
  claimTaskLease(input: ClaimTaskLeaseInput, auditEvent: StoredEvent): Promise<TaskLeaseRecord>;
  getActiveTaskLease(project: string, taskId: string): Promise<TaskLeaseRecord | null>;
  releaseTaskLease(input: ReleaseTaskLeaseInput): Promise<TaskLeaseRecord | null>;
  publishExecutorCapabilityProjection(
    input: PublishExecutorCapabilityProjectionInput,
  ): Promise<StoredExecutorCapabilityProjection>;
  getExecutorCapabilityProjection(
    coordinatorAgentId?: string,
  ): Promise<StoredExecutorCapabilityProjection | null>;
  publishWorkerFleetState(
    input: PublishWorkerFleetStateInput,
  ): Promise<StoredWorkerFleetState>;
  getWorkerFleetState(
    kind: WorkerFleetStateKind,
    publisherAgentId?: string,
  ): Promise<StoredWorkerFleetState | null>;
  /**
   * Every stored row for `kind`, newest first -- one per publisher. The table is
   * keyed (kind, publisher_agent_id), so several host bridges each own a row; a
   * reader that takes only the newest row sees whichever bridge heartbeated last
   * and drops the rest. Optional so adapters that predate multi-publisher fleets
   * keep compiling; readers fall back to getWorkerFleetState when it is absent.
   */
  listWorkerFleetStates?(
    kind: WorkerFleetStateKind,
  ): Promise<readonly StoredWorkerFleetState[]>;
  /**
   * Remove one publisher's row for `kind`, returning the removed row or null if
   * there was none. Registry rows never age out (presence has a freshness
   * window; the roster does not), so a retired host bridge's roster stayed
   * registered indefinitely and only that bridge's own identity could overwrite
   * it -- dcp2 kept listing codex-worker@gpt-5.6-terra long after its bridge was
   * gone (2026-09-24). Operator-only; optional like listWorkerFleetStates so
   * adapters that predate it keep compiling.
   */
  deleteWorkerFleetState?(
    kind: WorkerFleetStateKind,
    publisherAgentId: string,
  ): Promise<StoredWorkerFleetState | null>;
  listUnclaimedDispatchIntents(
    project: string | undefined,
    limit: number,
  ): Promise<StoredEvent[]>;
  claimDispatchIntent(
    input: ClaimDispatchIntentInput,
  ): Promise<DispatchIntentClaimRecord | null>;
  getDispatchIntentClaim(
    intentId: string,
  ): Promise<DispatchIntentClaimRecord | null>;
  recordDispatchIntentSpawnAttempt(
    intentId: string,
  ): Promise<DispatchIntentClaimRecord | null>;
}
