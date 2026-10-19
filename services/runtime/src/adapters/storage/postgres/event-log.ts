import { readFile } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import type { EventListFilters } from "../contract.js";
import type { StoredEvent } from "../../../platform/events/envelope.js";
import { PermanentError, TransientError } from "../../../platform/errors/index.js";
import { resolveRuntimeAsset } from "../../../platform/runtime-assets.js";
import { databaseMessage } from "../../shared/postgres-errors.js";
import { type EventRow, type IdempotentEventRow, mapEventRow, sameStoredEvent } from "./rows.js";
import { insertEventAndProject, projectFactFromEvent } from "./event-writes.js";

export class PostgresEventLog {
  constructor(private readonly pool: Pool) {}

  async init(): Promise<void> {
    const schemaSql = await readFile(
      resolveRuntimeAsset(
        import.meta.url,
        "src/adapters/storage/postgres/schema.sql",
        "assets/postgres/schema.sql",
      ),
      "utf8",
    );

    try {
      await this.pool.query(schemaSql);
    } catch (error) {
      throw new TransientError("Failed to initialize Postgres schema.", {
        message: databaseMessage(error),
      });
    }
  }

  async append(event: StoredEvent): Promise<StoredEvent> {
    let client: PoolClient | undefined;

    try {
      client = await this.pool.connect();
      await client.query("BEGIN");
      await insertEventAndProject(client, event);
      await client.query("COMMIT");
    } catch (error) {
      if (client) {
        await client.query("ROLLBACK");
      }

      throw new TransientError("Failed to append event to Postgres.", {
        message: databaseMessage(error),
      });
    } finally {
      client?.release();
    }

    return event;
  }

  async appendIdempotent(event: StoredEvent): Promise<{
    readonly event: StoredEvent;
    readonly inserted: boolean;
  }> {
    let client: PoolClient | undefined;

    try {
      client = await this.pool.connect();
      await client.query("BEGIN");
      const result = await client.query<IdempotentEventRow>(
        `WITH inserted AS (
           INSERT INTO events (event_id, timestamp, project, source, type, content, context)
           VALUES ($1::uuid, $2::timestamptz, $3, $4, $5, $6, $7::jsonb)
           ON CONFLICT (event_id) DO NOTHING
           RETURNING TRUE AS inserted, event_id, timestamp, project, source, type, content, context
         )
         SELECT inserted, event_id, timestamp, project, source, type, content, context
         FROM inserted
         UNION ALL
         SELECT FALSE AS inserted, event_id, timestamp, project, source, type, content, context
         FROM events
         WHERE event_id = $1::uuid AND NOT EXISTS (SELECT 1 FROM inserted)
         LIMIT 1`,
        [
          event.eventId,
          event.timestamp,
          event.project,
          event.source,
          event.type,
          event.content,
          event.context ? JSON.stringify(event.context) : null,
        ],
      );
      const row = result.rows[0];
      if (!row) {
        throw new TransientError("Failed to read idempotent event append result from Postgres.");
      }

      const storedEvent = mapEventRow(row);
      if (!row.inserted && !sameStoredEvent(event, storedEvent)) {
        throw new PermanentError(
          "Idempotent event ID matched a different stored payload.",
          422,
          {
            event_id: event.eventId,
          },
        );
      }

      if (row.inserted) {
        await projectFactFromEvent(client, storedEvent);
      }
      await client.query("COMMIT");
      return {
        event: storedEvent,
        inserted: row.inserted,
      };
    } catch (error) {
      if (client) {
        await client.query("ROLLBACK");
      }
      if (error instanceof PermanentError) {
        throw error;
      }

      throw new TransientError("Failed to append event idempotently to Postgres.", {
        message: databaseMessage(error),
      });
    } finally {
      client?.release();
    }
  }

  async listRecent(filters: EventListFilters): Promise<StoredEvent[]> {
    const values: unknown[] = [];
    const whereClauses: string[] = [];

    if (filters.projects) {
      values.push(filters.projects);
      whereClauses.push(`project = ANY($${values.length}::text[])`);
    }

    if (filters.since) {
      values.push(filters.since);
      whereClauses.push(`timestamp >= $${values.length}::timestamptz`);
    }

    if (filters.until) {
      values.push(filters.until);
      whereClauses.push(`timestamp <= $${values.length}::timestamptz`);
    }

    if (filters.source) {
      values.push(filters.source);
      whereClauses.push(`source = $${values.length}`);
    }

    if (filters.type) {
      values.push(filters.type);
      whereClauses.push(`type = $${values.length}`);
    }

    values.push(filters.limit);
    const limitParam = values.length;

    let offsetSql = "";
    if (filters.offset !== undefined && filters.offset > 0) {
      values.push(filters.offset);
      offsetSql = ` OFFSET $${values.length}`;
    }

    const whereSql =
      whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const sortDirection = filters.order === "asc" ? "ASC" : "DESC";

    try {
      const result = await this.pool.query<EventRow>(
        `SELECT event_id, timestamp, project, source, type, content, context
         FROM events
         ${whereSql}
         ORDER BY timestamp ${sortDirection}, event_id ${sortDirection}
         LIMIT $${limitParam}${offsetSql}`,
        values,
      );

      return result.rows.map(mapEventRow);
    } catch (error) {
      throw new TransientError("Failed to read events from Postgres.", {
        message: databaseMessage(error),
      });
    }
  }

  async healthcheck(): Promise<{ detail?: string; healthy: boolean }> {
    try {
      await this.pool.query("SELECT 1");
      return { healthy: true };
    } catch (error) {
      return {
        detail: databaseMessage(error),
        healthy: false,
      };
    }
  }

/**
   * Cheap COUNT(*) over the events table. Surfaced in /ready so an
   * operator sees the database is responsive on a real query, not just
   * SELECT 1. Returns null if the query fails — the handler treats
   * that as "unknown" rather than "degraded" (degraded comes from the
   * boolean healthcheck above).
   */
  async eventCount(): Promise<number | null> {
    try {
      const r = await this.pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM events",
      );
      return Number(r.rows[0]?.count ?? "0");
    } catch {
      return null;
    }
  }

/**
   * Cheap COUNT(*) over the projected_facts table. Surfaced in /ready
   * so an operator sees the projection layer is responsive and gives
   * a quick "is the projection roughly current" signal when read
   * alongside event_count. Returns null on query failure (same
   * semantics as eventCount above).
   */
  async projectedFactCount(): Promise<number | null> {
    try {
      const r = await this.pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM projected_facts",
      );
      return Number(r.rows[0]?.count ?? "0");
    } catch {
      return null;
    }
  }
}
