import { stableJson } from "@datacore/runtime-contracts/json";
import type {
  DispatchIntentClaimRecord,
  ProjectedFact,
  StoredAgentCredential,
  StoredAgentRecord,
  StoredExecutorCapabilityProjection,
  StoredWorkerFleetState,
  TaskLeaseRecord,
  WorkerFleetStateKind,
} from "../contract.js";
import { WORKER_FLEET_STATE_KINDS } from "../contract.js";
import { formatPostgresTimestamp as formatTimestamp } from "../../shared/postgres-time.js";
import type { PostgresEventRow } from "../../shared/postgres-events.js";
import { PermanentError, TransientError } from "../../../platform/errors/index.js";
import type { EventContext, StoredEvent } from "../../../platform/events/envelope.js";

export type EventRow = PostgresEventRow;

export interface IdempotentEventRow extends EventRow {
  readonly inserted: boolean;
}

export interface FactRow {
  readonly context: EventContext | null;
  readonly fact_id: string;
  readonly project: string;
  readonly source: string;
  readonly source_event_id: string;
  readonly summary: string;
  readonly tags: string[] | null;
  readonly timestamp: Date | string;
  readonly type: string;
}

export interface SelectedTaskRow {
  readonly project: string;
  readonly task_id: string;
  readonly total_count: number | string;
}

export interface AgentRow {
  readonly agent_id: string;
  readonly created_at: Date | string;
  readonly digest_version: number;
  readonly expires_at: Date | string | null;
  readonly revoked_at: Date | string | null;
  readonly scopes: string[] | null;
  readonly token_digest: string;
}

export interface TaskLeaseRow {
  readonly claimed_at: Date | string;
  readonly claimant_agent_id: string;
  readonly expires_at: Date | string;
  readonly lease_id: string;
  readonly project: string;
  readonly released_at: Date | string | null;
  readonly task_id: string;
  readonly task_type: string | null;
}

export interface ExecutorCapabilityProjectionRow {
  readonly capability_count: number | string;
  readonly contract: string;
  readonly coordinator_agent_id: string;
  readonly generated_at: Date | string;
  readonly projection: unknown;
  readonly projection_version: number | string;
  readonly stored_at: Date | string;
}

export interface DispatchIntentClaimRow {
  readonly claimant_agent_id: string;
  readonly claimed_at: Date | string;
  readonly expires_at: Date | string;
  readonly intent_id: string;
  readonly project: string;
  readonly spawn_attempted_at: Date | string | null;
}

export interface WorkerFleetStateRow {
  readonly contract: string;
  readonly entry_count: number | string;
  readonly generated_at: Date | string;
  readonly kind: string;
  readonly payload: unknown;
  readonly publisher_agent_id: string;
  readonly state_version: number | string;
  readonly stored_at: Date | string;
}

export const FACT_EVENT_TYPES = new Set(["decision", "lesson"]);

export function mapEventRow(row: EventRow): StoredEvent {
  return {
    content: row.content,
    context: row.context ?? undefined,
    eventId: row.event_id,
    project: row.project,
    source: row.source,
    timestamp: formatTimestamp(row.timestamp),
    type: row.type,
  };
}

export function sameStoredEvent(left: StoredEvent, right: StoredEvent): boolean {
  return left.eventId === right.eventId
    && left.project === right.project
    && left.source === right.source
    && left.type === right.type
    && left.content === right.content
    && stableJson(left.context ?? null) === stableJson(right.context ?? null);
}

export function mapFactRow(row: FactRow): ProjectedFact {
  return {
    context: row.context ?? undefined,
    factId: row.fact_id,
    project: row.project,
    source: row.source,
    sourceEventId: row.source_event_id,
    summary: row.summary,
    tags: row.tags ?? [],
    timestamp: formatTimestamp(row.timestamp),
    type: row.type,
  };
}

export function mapAgentRow(row: AgentRow): StoredAgentRecord {
  return {
    agentId: row.agent_id,
    createdAt: formatTimestamp(row.created_at),
    ...(row.expires_at ? { expiresAt: formatTimestamp(row.expires_at) } : {}),
    revokedAt: row.revoked_at ? formatTimestamp(row.revoked_at) : undefined,
    scopes: row.scopes ?? [],
  };
}

export function mapAgentCredentialRow(row: AgentRow): StoredAgentCredential {
  return {
    ...mapAgentRow(row),
    digestVersion: row.digest_version,
    tokenDigest: row.token_digest,
  };
}

export function mapTaskLeaseRow(row: TaskLeaseRow): TaskLeaseRecord {
  return {
    claimedAt: formatTimestamp(row.claimed_at),
    claimantAgentId: row.claimant_agent_id,
    expiresAt: formatTimestamp(row.expires_at),
    leaseId: row.lease_id,
    project: row.project,
    releasedAt: row.released_at ? formatTimestamp(row.released_at) : undefined,
    taskId: row.task_id,
    taskType: row.task_type ?? undefined,
  };
}

export function mapDispatchIntentClaimRow(
  row: DispatchIntentClaimRow,
): DispatchIntentClaimRecord {
  return {
    claimantAgentId: row.claimant_agent_id,
    claimedAt: formatTimestamp(row.claimed_at),
    expiresAt: formatTimestamp(row.expires_at),
    intentId: row.intent_id,
    project: row.project,
    spawnAttemptedAt: row.spawn_attempted_at
      ? formatTimestamp(row.spawn_attempted_at)
      : null,
  };
}

export function mapExecutorCapabilityProjectionRow(
  row: ExecutorCapabilityProjectionRow,
): StoredExecutorCapabilityProjection {
  return {
    capabilityCount: Number(row.capability_count),
    contract: row.contract,
    coordinatorAgentId: row.coordinator_agent_id,
    generatedAt: formatTimestamp(row.generated_at),
    projection: row.projection,
    projectionVersion: Number(row.projection_version),
    storedAt: formatTimestamp(row.stored_at),
  };
}

export function mapWorkerFleetStateRow(
  row: WorkerFleetStateRow,
): StoredWorkerFleetState {
  // Validated rather than cast. `kind` is text in the column so a new fleet fact
  // does not need a migration, which means the column cannot be the thing that
  // rejects an unknown value, so the read path has to.
  if (!(WORKER_FLEET_STATE_KINDS as readonly string[]).includes(row.kind)) {
    throw new TransientError(
      "Worker fleet state row carries a kind this Runtime does not recognize.",
      { kind: row.kind, publisherAgentId: row.publisher_agent_id },
    );
  }

  return {
    contract: row.contract,
    entryCount: Number(row.entry_count),
    generatedAt: formatTimestamp(row.generated_at),
    kind: row.kind as WorkerFleetStateKind,
    payload: row.payload,
    publisherAgentId: row.publisher_agent_id,
    stateVersion: Number(row.state_version),
    storedAt: formatTimestamp(row.stored_at),
  };
}

export function readContextTags(context: EventContext | undefined): string[] {
  const rawValue = context?.tags;
  if (!Array.isArray(rawValue)) {
    return [];
  }

  return rawValue.filter(
    (entry): entry is string => typeof entry === "string" && entry.length > 0,
  );
}
