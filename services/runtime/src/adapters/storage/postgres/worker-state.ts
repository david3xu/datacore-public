import type { Pool } from "pg";
import type {
  PublishExecutorCapabilityProjectionInput,
  PublishWorkerFleetStateInput,
  StoredExecutorCapabilityProjection,
  StoredWorkerFleetState,
  WorkerFleetStateKind,
} from "../contract.js";
import { TransientError } from "../../../platform/errors/index.js";
import { databaseMessage } from "../../shared/postgres-errors.js";
import {
  type ExecutorCapabilityProjectionRow,
  mapExecutorCapabilityProjectionRow,
  mapWorkerFleetStateRow,
  type WorkerFleetStateRow,
} from "./rows.js";

export class PostgresWorkerState {
  constructor(private readonly pool: Pool) {}

  async publishExecutorCapabilityProjection(
    input: PublishExecutorCapabilityProjectionInput,
  ): Promise<StoredExecutorCapabilityProjection> {
    try {
      const result = await this.pool.query<ExecutorCapabilityProjectionRow>(
        `INSERT INTO executor_capability_projections (
            coordinator_agent_id,
            projection_version,
            contract,
            generated_at,
            stored_at,
            capability_count,
            projection
          )
          VALUES ($1, 1, $2, $3, now(), $4, $5)
          ON CONFLICT (coordinator_agent_id) DO UPDATE
            SET projection_version =
                  executor_capability_projections.projection_version + 1,
                contract = EXCLUDED.contract,
                generated_at = EXCLUDED.generated_at,
                stored_at = now(),
                capability_count = EXCLUDED.capability_count,
                projection = EXCLUDED.projection
          RETURNING
            coordinator_agent_id,
            projection_version,
            contract,
            generated_at,
            stored_at,
            capability_count,
            projection`,
        [
          input.coordinatorAgentId,
          input.contract,
          input.generatedAt,
          input.capabilityCount,
          JSON.stringify(input.projection),
        ],
      );
      const row = result.rows[0];
      if (!row) {
        throw new TransientError(
          "Executor capability projection upsert returned no row.",
          { coordinatorAgentId: input.coordinatorAgentId },
        );
      }
      return mapExecutorCapabilityProjectionRow(row);
    } catch (error) {
      if (error instanceof TransientError) {
        throw error;
      }
      throw new TransientError(
        "Failed to publish executor capability projection in Postgres.",
        { message: databaseMessage(error) },
      );
    }
  }

  async getExecutorCapabilityProjection(
    coordinatorAgentId?: string,
  ): Promise<StoredExecutorCapabilityProjection | null> {
    try {
      const result = coordinatorAgentId
        ? await this.pool.query<ExecutorCapabilityProjectionRow>(
            `SELECT
                coordinator_agent_id,
                projection_version,
                contract,
                generated_at,
                stored_at,
                capability_count,
                projection
             FROM executor_capability_projections
             WHERE coordinator_agent_id = $1
             LIMIT 1`,
            [coordinatorAgentId],
          )
        : await this.pool.query<ExecutorCapabilityProjectionRow>(
            `SELECT
                coordinator_agent_id,
                projection_version,
                contract,
                generated_at,
                stored_at,
                capability_count,
                projection
             FROM executor_capability_projections
             ORDER BY stored_at DESC, id DESC
             LIMIT 1`,
          );
      return result.rows[0]
        ? mapExecutorCapabilityProjectionRow(result.rows[0])
        : null;
    } catch (error) {
      throw new TransientError(
        "Failed to read executor capability projection from Postgres.",
        { message: databaseMessage(error) },
      );
    }
  }

  async publishWorkerFleetState(
    input: PublishWorkerFleetStateInput,
  ): Promise<StoredWorkerFleetState> {
    try {
      const result = await this.pool.query<WorkerFleetStateRow>(
        `INSERT INTO worker_fleet_state (
            kind,
            publisher_agent_id,
            state_version,
            contract,
            generated_at,
            stored_at,
            entry_count,
            payload
          )
          VALUES ($1, $2, 1, $3, $4, now(), $5, $6)
          ON CONFLICT (kind, publisher_agent_id) DO UPDATE
            SET state_version = worker_fleet_state.state_version + 1,
                contract = EXCLUDED.contract,
                generated_at = EXCLUDED.generated_at,
                stored_at = now(),
                entry_count = EXCLUDED.entry_count,
                payload = EXCLUDED.payload
          RETURNING
            kind,
            publisher_agent_id,
            state_version,
            contract,
            generated_at,
            stored_at,
            entry_count,
            payload`,
        [
          input.kind,
          input.publisherAgentId,
          input.contract,
          input.generatedAt,
          input.entryCount,
          JSON.stringify(input.payload),
        ],
      );
      const row = result.rows[0];
      if (!row) {
        throw new TransientError(
          "Worker fleet state upsert returned no row.",
          { kind: input.kind, publisherAgentId: input.publisherAgentId },
        );
      }
      return mapWorkerFleetStateRow(row);
    } catch (error) {
      if (error instanceof TransientError) {
        throw error;
      }
      throw new TransientError(
        "Failed to publish worker fleet state in Postgres.",
        { kind: input.kind, message: databaseMessage(error) },
      );
    }
  }

  async getWorkerFleetState(
    kind: WorkerFleetStateKind,
    publisherAgentId?: string,
  ): Promise<StoredWorkerFleetState | null> {
    try {
      const result = publisherAgentId
        ? await this.pool.query<WorkerFleetStateRow>(
            `SELECT
                kind,
                publisher_agent_id,
                state_version,
                contract,
                generated_at,
                stored_at,
                entry_count,
                payload
             FROM worker_fleet_state
             WHERE kind = $1 AND publisher_agent_id = $2
             LIMIT 1`,
            [kind, publisherAgentId],
          )
        : await this.pool.query<WorkerFleetStateRow>(
            `SELECT
                kind,
                publisher_agent_id,
                state_version,
                contract,
                generated_at,
                stored_at,
                entry_count,
                payload
             FROM worker_fleet_state
             WHERE kind = $1
             ORDER BY stored_at DESC, id DESC
             LIMIT 1`,
            [kind],
          );
      return result.rows[0] ? mapWorkerFleetStateRow(result.rows[0]) : null;
    } catch (error) {
      throw new TransientError(
        "Failed to read worker fleet state from Postgres.",
        { kind, message: databaseMessage(error) },
      );
    }
  }

  async listWorkerFleetStates(
    kind: WorkerFleetStateKind,
  ): Promise<readonly StoredWorkerFleetState[]> {
    try {
      const result = await this.pool.query<WorkerFleetStateRow>(
        `SELECT
            kind,
            publisher_agent_id,
            state_version,
            contract,
            generated_at,
            stored_at,
            entry_count,
            payload
         FROM worker_fleet_state
         WHERE kind = $1
         ORDER BY stored_at DESC, id DESC`,
        [kind],
      );
      return result.rows.map(mapWorkerFleetStateRow);
    } catch (error) {
      throw new TransientError(
        "Failed to list worker fleet state from Postgres.",
        { kind, message: databaseMessage(error) },
      );
    }
  }

  async deleteWorkerFleetState(
    kind: WorkerFleetStateKind,
    publisherAgentId: string,
  ): Promise<StoredWorkerFleetState | null> {
    try {
      const result = await this.pool.query<WorkerFleetStateRow>(
        `DELETE FROM worker_fleet_state
          WHERE kind = $1 AND publisher_agent_id = $2
          RETURNING
            kind,
            publisher_agent_id,
            state_version,
            contract,
            generated_at,
            stored_at,
            entry_count,
            payload`,
        [kind, publisherAgentId],
      );
      return result.rows[0] ? mapWorkerFleetStateRow(result.rows[0]) : null;
    } catch (error) {
      throw new TransientError(
        "Failed to delete worker fleet state from Postgres.",
        { kind, message: databaseMessage(error), publisher_agent_id: publisherAgentId },
      );
    }
  }
}
