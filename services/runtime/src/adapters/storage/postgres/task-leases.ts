import type { Pool, PoolClient } from "pg";
import type { ClaimTaskLeaseInput, ReleaseTaskLeaseInput, TaskLeaseRecord } from "../contract.js";
import type { StoredEvent } from "../../../platform/events/envelope.js";
import { PermanentError, TransientError } from "../../../platform/errors/index.js";
import { databaseMessage } from "../../shared/postgres-errors.js";
import { mapTaskLeaseRow, type TaskLeaseRow } from "./rows.js";
import { TASK_ID_SQL, TASK_STATUS_SQL } from "./task-sql.js";
import { insertEventAndProject } from "./event-writes.js";

export class PostgresTaskLeases {
  constructor(private readonly pool: Pool) {}

  async claimTaskLease(
    input: ClaimTaskLeaseInput,
    auditEvent: StoredEvent,
  ): Promise<TaskLeaseRecord> {
    let client: PoolClient | undefined;

    try {
      client = await this.pool.connect();
      await client.query("BEGIN");

      const latestTask = await client.query<{
        readonly project: string;
        readonly status: string;
        readonly task_id: string;
        readonly task_type: string | null;
      }>(
        `SELECT
           project,
           ${TASK_STATUS_SQL} AS status,
           ${TASK_ID_SQL} AS task_id,
           NULLIF(BTRIM(context->>'task_type'), '') AS task_type
         FROM events
         WHERE project = $1
           AND type LIKE 'task_%'
           AND BTRIM(context->>'task_id') = $2
         ORDER BY timestamp DESC, event_id DESC
         LIMIT 1`,
        [input.project, input.taskId],
      );

      const task = latestTask.rows[0];
      if (!task) {
        throw new PermanentError("Cannot claim a task that does not exist.", 404, {
          project: input.project,
          task_id: input.taskId,
        });
      }

      if (!input.runnableStatuses.includes(task.status)) {
        throw new PermanentError("Task is not runnable for claiming.", 409, {
          project: input.project,
          runnable_statuses: [...input.runnableStatuses],
          status: task.status,
          task_id: input.taskId,
        });
      }

      const claimed = await client.query<TaskLeaseRow>(
        `INSERT INTO task_leases
           (project, task_id, claimant_agent_id, lease_id, task_type, claimed_at, expires_at, released_at)
         VALUES
           ($1, $2, $3, $4::uuid, $5, now(), now() + ($6::text || ' seconds')::interval, NULL)
         ON CONFLICT (project, task_id) DO UPDATE
           SET claimant_agent_id = EXCLUDED.claimant_agent_id,
               lease_id = EXCLUDED.lease_id,
               task_type = EXCLUDED.task_type,
               claimed_at = EXCLUDED.claimed_at,
               expires_at = EXCLUDED.expires_at,
               released_at = NULL
         WHERE task_leases.released_at IS NOT NULL
            OR task_leases.expires_at <= now()
         RETURNING
           project,
           task_id,
           claimant_agent_id,
           lease_id,
           task_type,
           claimed_at,
           expires_at,
           released_at`,
        [
          input.project,
          input.taskId,
          input.claimantAgentId,
          input.leaseId,
          task.task_type,
          String(input.leaseSeconds),
        ],
      );

      const lease = claimed.rows[0];
      if (!lease) {
        throw new PermanentError("Task already has an active lease.", 409, {
          project: input.project,
          task_id: input.taskId,
        });
      }

      await insertEventAndProject(client, auditEvent);
      await client.query("COMMIT");
      return mapTaskLeaseRow(lease);
    } catch (error) {
      if (client) {
        await client.query("ROLLBACK");
      }

      if (error instanceof TransientError || error instanceof PermanentError) {
        throw error;
      }

      throw new TransientError("Failed to claim task lease in Postgres.", {
        message: databaseMessage(error),
      });
    } finally {
      client?.release();
    }
  }

  async releaseTaskLease(
    input: ReleaseTaskLeaseInput,
  ): Promise<TaskLeaseRecord | null> {
    try {
      const result = await this.pool.query<TaskLeaseRow>(
        `UPDATE task_leases
            SET released_at = now()
          WHERE project = $1
            AND task_id = $2
            AND lease_id = $3::uuid
            AND claimant_agent_id = $4
            AND released_at IS NULL
            AND expires_at > now()
          RETURNING
            project,
            task_id,
            claimant_agent_id,
            lease_id,
            task_type,
            claimed_at,
            expires_at,
            released_at`,
        [
          input.project,
          input.taskId,
          input.leaseId,
          input.claimantAgentId,
        ],
      );
      return result.rows[0] ? mapTaskLeaseRow(result.rows[0]) : null;
    } catch (error) {
      throw new TransientError("Failed to release task lease in Postgres.", {
        message: databaseMessage(error),
      });
    }
  }

  async getActiveTaskLease(project: string, taskId: string): Promise<TaskLeaseRecord | null> {
    try {
      const result = await this.pool.query<TaskLeaseRow>(
        `SELECT
            project,
            task_id,
            claimant_agent_id,
            lease_id,
            task_type,
            claimed_at,
            expires_at,
            released_at
         FROM task_leases
         WHERE project = $1
           AND task_id = $2
           AND released_at IS NULL
           AND expires_at > now()
         ORDER BY claimed_at DESC, lease_id DESC
         LIMIT 1`,
        [project, taskId],
      );
      return result.rows[0] ? mapTaskLeaseRow(result.rows[0]) : null;
    } catch (error) {
      throw new TransientError("Failed to read active task lease from Postgres.", {
        message: databaseMessage(error),
      });
    }
  }
}
