import type { Pool } from "pg";
import type {
  ClaimDispatchIntentInput,
  ClaimTaskLeaseInput,
  CreateAgentRecordInput,
  DispatchIntentClaimRecord,
  EventListFilters,
  FactListFilters,
  ProjectedFact,
  PublishExecutorCapabilityProjectionInput,
  PublishWorkerFleetStateInput,
  ReleaseTaskLeaseInput,
  StoredAgentCredential,
  StoredAgentRecord,
  StoredExecutorCapabilityProjection,
  StoredWorkerFleetState,
  StorageAdapter,
  TaskHistoryFilters,
  TaskHistoryScanResult,
  TaskLeaseRecord,
  WorkerFleetStateKind,
} from "../contract.js";
import type { StoredEvent } from "../../../platform/events/envelope.js";
import { PostgresAgents } from "./agents.js";
import { PostgresDispatchIntents } from "./dispatch-intents.js";
import { PostgresEventLog } from "./event-log.js";
import { PostgresFacts } from "./facts.js";
import { PostgresTaskHistory } from "./task-history.js";
import { PostgresTaskLeases } from "./task-leases.js";
import { PostgresWorkerState } from "./worker-state.js";

export class PostgresEventStore implements StorageAdapter {
  private readonly events: PostgresEventLog;
  private readonly taskHistory: PostgresTaskHistory;
  private readonly facts: PostgresFacts;
  private readonly leases: PostgresTaskLeases;
  private readonly workerState: PostgresWorkerState;
  private readonly dispatchIntents: PostgresDispatchIntents;
  private readonly agents: PostgresAgents;

  constructor(pool: Pool) {
    this.events = new PostgresEventLog(pool);
    this.taskHistory = new PostgresTaskHistory(pool);
    this.facts = new PostgresFacts(pool);
    this.leases = new PostgresTaskLeases(pool);
    this.workerState = new PostgresWorkerState(pool);
    this.dispatchIntents = new PostgresDispatchIntents(pool);
    this.agents = new PostgresAgents(pool);
  }

  async init(): Promise<void> {
    return this.events.init();
  }

  async append(event: StoredEvent): Promise<StoredEvent> {
    return this.events.append(event);
  }

  async appendIdempotent(event: StoredEvent): Promise<{
    readonly event: StoredEvent;
    readonly inserted: boolean;
  }> {
    return this.events.appendIdempotent(event);
  }

  async listRecent(filters: EventListFilters): Promise<StoredEvent[]> {
    return this.events.listRecent(filters);
  }

  async healthcheck(): Promise<{ detail?: string; healthy: boolean }> {
    return this.events.healthcheck();
  }

  async eventCount(): Promise<number | null> {
    return this.events.eventCount();
  }

  async projectedFactCount(): Promise<number | null> {
    return this.events.projectedFactCount();
  }

  async listTaskHistory(filters: TaskHistoryFilters): Promise<TaskHistoryScanResult> {
    return this.taskHistory.listTaskHistory(filters);
  }

  async listFacts(filters: FactListFilters): Promise<ProjectedFact[]> {
    return this.facts.listFacts(filters);
  }

  async rebuildFactsProjection(): Promise<{ rebuilt: number }> {
    return this.facts.rebuildFactsProjection();
  }

  async claimTaskLease(
    input: ClaimTaskLeaseInput,
    auditEvent: StoredEvent,
  ): Promise<TaskLeaseRecord> {
    return this.leases.claimTaskLease(input, auditEvent);
  }

  async releaseTaskLease(
    input: ReleaseTaskLeaseInput,
  ): Promise<TaskLeaseRecord | null> {
    return this.leases.releaseTaskLease(input);
  }

  async getActiveTaskLease(project: string, taskId: string): Promise<TaskLeaseRecord | null> {
    return this.leases.getActiveTaskLease(project, taskId);
  }

  async publishExecutorCapabilityProjection(
    input: PublishExecutorCapabilityProjectionInput,
  ): Promise<StoredExecutorCapabilityProjection> {
    return this.workerState.publishExecutorCapabilityProjection(input);
  }

  async getExecutorCapabilityProjection(
    coordinatorAgentId?: string,
  ): Promise<StoredExecutorCapabilityProjection | null> {
    return this.workerState.getExecutorCapabilityProjection(coordinatorAgentId);
  }

  async publishWorkerFleetState(
    input: PublishWorkerFleetStateInput,
  ): Promise<StoredWorkerFleetState> {
    return this.workerState.publishWorkerFleetState(input);
  }

  async getWorkerFleetState(
    kind: WorkerFleetStateKind,
    publisherAgentId?: string,
  ): Promise<StoredWorkerFleetState | null> {
    return this.workerState.getWorkerFleetState(kind, publisherAgentId);
  }

  async listWorkerFleetStates(
    kind: WorkerFleetStateKind,
  ): Promise<readonly StoredWorkerFleetState[]> {
    return this.workerState.listWorkerFleetStates(kind);
  }

  async deleteWorkerFleetState(
    kind: WorkerFleetStateKind,
    publisherAgentId: string,
  ): Promise<StoredWorkerFleetState | null> {
    return this.workerState.deleteWorkerFleetState(kind, publisherAgentId);
  }

  async listUnclaimedDispatchIntents(
    project: string | undefined,
    limit: number,
  ): Promise<StoredEvent[]> {
    return this.dispatchIntents.listUnclaimedDispatchIntents(project, limit);
  }

  async claimDispatchIntent(
    input: ClaimDispatchIntentInput,
  ): Promise<DispatchIntentClaimRecord | null> {
    return this.dispatchIntents.claimDispatchIntent(input);
  }

  async getDispatchIntentClaim(
    intentId: string,
  ): Promise<DispatchIntentClaimRecord | null> {
    return this.dispatchIntents.getDispatchIntentClaim(intentId);
  }

  async recordDispatchIntentSpawnAttempt(
    intentId: string,
  ): Promise<DispatchIntentClaimRecord | null> {
    return this.dispatchIntents.recordDispatchIntentSpawnAttempt(intentId);
  }

  async findActiveAgentById(agentId: string): Promise<StoredAgentRecord | null> {
    return this.agents.findActiveAgentById(agentId);
  }

  async findActiveAgentByTokenDigest(
    tokenDigest: string,
  ): Promise<StoredAgentCredential | null> {
    return this.agents.findActiveAgentByTokenDigest(tokenDigest);
  }

  async createAgent(input: CreateAgentRecordInput): Promise<StoredAgentRecord> {
    return this.agents.createAgent(input);
  }

  async revokeAgent(agentId: string): Promise<StoredAgentRecord | null> {
    return this.agents.revokeAgent(agentId);
  }

  async listAgents(includeRevoked: boolean): Promise<readonly StoredAgentRecord[]> {
    return this.agents.listAgents(includeRevoked);
  }
}
