import type { Pool } from "pg";
import type { ClaimDispatchIntentInput, DispatchIntentClaimRecord } from "../contract.js";
import type { StoredEvent } from "../../../platform/events/envelope.js";
import { TransientError } from "../../../platform/errors/index.js";
import { DISPATCH_INTENT_EVENT_TYPE } from "../../../platform/events/types.js";
import { databaseMessage } from "../../shared/postgres-errors.js";
import {
  type DispatchIntentClaimRow,
  mapDispatchIntentClaimRow,
  mapEventRow,
  type EventRow,
} from "./rows.js";
import {
  qualifyTaskSql,
  TASK_ID_SQL,
  TASK_STATUS_SQL,
  TERMINAL_TASK_STATUSES,
} from "./task-sql.js";

export class PostgresDispatchIntents {
  constructor(private readonly pool: Pool) {}

  async listUnclaimedDispatchIntents(
    project: string | undefined,
    limit: number,
  ): Promise<StoredEvent[]> {
    try {
      // LEFT JOIN plus IS NULL rather than NOT EXISTS on a subquery so the
      // partial index on (project, context->>'intent_id') can serve the scan.
      // Ordered oldest first: this is a FIFO work queue, not a stack.
      //
      // The scalar subquery excludes intents whose task has already reached a
      // terminal status. Without it the queue hands out work for dead tasks: an
      // intent outlives the task it targets, so a task that completed or failed
      // after its intent was recorded still gets claimed and spawns a real worker
      // against a real worktree. Observed 2026-08-26 -- five intents for a task
      // that had been failed hours earlier sat at the head of the FIFO, so they
      // would have been the FIRST thing a newly-enabled poller dispatched.
      //
      // Deliberately fail-open on an unknown task: COALESCE to '' means a work_id
      // with no task events is NOT excluded. Unknown is not the same as dead, and
      // silently dropping work whose status cannot be established would be a
      // worse failure than dispatching it.
      //
      // The NOT EXISTS clause is the work_id dedup. Claims are unique on intent_id
      // and nothing keys on work_id, so N sibling intents for one work item were N
      // independently claimable spawns: the poller takes one per tick, and on
      // consecutive ticks that is two workers on one git worktree, which ADR 0027
      // calls worse than dispatching nothing at all. Excluding a work item that
      // already holds an UNEXPIRED claim closes it without breaking retries -- a
      // claim whose lease has run out stops suppressing its siblings, and that is
      // exactly the path a genuine retry takes.
      const result = await this.pool.query<EventRow>(
        `SELECT e.event_id, e.timestamp, e.project, e.source, e.type,
                e.content, e.context
           FROM events e
           LEFT JOIN dispatch_intent_claims c
             ON c.intent_id = e.context->>'intent_id'
          WHERE e.type = $1
            AND e.context ? 'intent_id'
            AND c.id IS NULL
            AND ($2::text IS NULL OR e.project = $2)
            AND COALESCE((
                  SELECT ${qualifyTaskSql(TASK_STATUS_SQL, "te")}
                    FROM events te
                   WHERE te.project = e.project
                     AND ${qualifyTaskSql(TASK_ID_SQL, "te")} = e.context->>'work_id'
                   ORDER BY te.timestamp DESC, te.event_id DESC
                   LIMIT 1
                ), '') <> ALL($4::text[])
            AND NOT EXISTS (
                  SELECT 1
                    FROM dispatch_intent_claims c2
                    JOIN events e2
                      ON e2.context->>'intent_id' = c2.intent_id
                     AND e2.type = $1
                   WHERE e2.project = e.project
                     AND e2.context->>'work_id' = e.context->>'work_id'
                     AND c2.expires_at > now()
                )
          ORDER BY e.timestamp ASC, e.event_id ASC
          LIMIT $3`,
        [
          DISPATCH_INTENT_EVENT_TYPE,
          project ?? null,
          limit,
          [...TERMINAL_TASK_STATUSES],
        ],
      );
      return result.rows.map(mapEventRow);
    } catch (error) {
      throw new TransientError(
        "Failed to list unclaimed dispatch intents from Postgres.",
        { message: databaseMessage(error) },
      );
    }
  }

  async claimDispatchIntent(
    input: ClaimDispatchIntentInput,
  ): Promise<DispatchIntentClaimRecord | null> {
    try {
      // ON CONFLICT DO NOTHING, never DO UPDATE. A conflict means the claim is
      // already held, and returning null tells the caller to skip rather than
      // steal it. There is no release path by design (ADR 0027), so a claim is
      // permanent and stealing would be the one route to a double spawn.
      const result = await this.pool.query<DispatchIntentClaimRow>(
        `INSERT INTO dispatch_intent_claims (
            project, intent_id, claimant_agent_id, claimed_at, expires_at
          )
          VALUES ($1, $2, $3, now(), now() + make_interval(secs => $4::double precision))
          ON CONFLICT (intent_id) DO NOTHING
          RETURNING project, intent_id, claimant_agent_id, claimed_at,
                    expires_at, spawn_attempted_at`,
        [
          input.project,
          input.intentId,
          input.claimantAgentId,
          input.leaseSeconds,
        ],
      );
      return result.rows[0]
        ? mapDispatchIntentClaimRow(result.rows[0])
        : null;
    } catch (error) {
      throw new TransientError(
        "Failed to claim dispatch intent in Postgres.",
        { message: databaseMessage(error) },
      );
    }
  }

  async getDispatchIntentClaim(
    intentId: string,
  ): Promise<DispatchIntentClaimRecord | null> {
    try {
      const result = await this.pool.query<DispatchIntentClaimRow>(
        `SELECT project, intent_id, claimant_agent_id, claimed_at,
                expires_at, spawn_attempted_at
           FROM dispatch_intent_claims
          WHERE intent_id = $1
          LIMIT 1`,
        [intentId],
      );
      return result.rows[0]
        ? mapDispatchIntentClaimRow(result.rows[0])
        : null;
    } catch (error) {
      throw new TransientError(
        "Failed to read dispatch intent claim from Postgres.",
        { message: databaseMessage(error) },
      );
    }
  }

  async recordDispatchIntentSpawnAttempt(
    intentId: string,
  ): Promise<DispatchIntentClaimRecord | null> {
    try {
      // COALESCE keeps the first attempt timestamp. A later re-claim path must be
      // able to see that a spawn was already attempted and refuse, so overwriting
      // would erase the evidence that makes refusal possible.
      const result = await this.pool.query<DispatchIntentClaimRow>(
        `UPDATE dispatch_intent_claims
            SET spawn_attempted_at = COALESCE(spawn_attempted_at, now())
          WHERE intent_id = $1
          RETURNING project, intent_id, claimant_agent_id, claimed_at,
                    expires_at, spawn_attempted_at`,
        [intentId],
      );
      return result.rows[0]
        ? mapDispatchIntentClaimRow(result.rows[0])
        : null;
    } catch (error) {
      throw new TransientError(
        "Failed to record dispatch intent spawn attempt in Postgres.",
        { message: databaseMessage(error) },
      );
    }
  }
}
