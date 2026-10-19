import type { Pool, PoolClient } from "pg";
import type { FactListFilters, ProjectedFact } from "../contract.js";
import { TransientError } from "../../../platform/errors/index.js";
import { databaseMessage } from "../../shared/postgres-errors.js";
import {
  type EventRow,
  type FactRow,
  FACT_EVENT_TYPES,
  mapEventRow,
  mapFactRow,
} from "./rows.js";
import { projectFactFromEvent } from "./event-writes.js";

export class PostgresFacts {
  constructor(private readonly pool: Pool) {}

  async listFacts(filters: FactListFilters): Promise<ProjectedFact[]> {
    const values: unknown[] = [];
    const whereClauses: string[] = [];

    if (filters.projects) {
      values.push(filters.projects);
      whereClauses.push(`project = ANY($${values.length}::text[])`);
    }

    if (filters.type) {
      values.push(filters.type);
      whereClauses.push(`type = $${values.length}`);
    }

    if (filters.tag) {
      values.push(filters.tag);
      whereClauses.push(`$${values.length} = ANY(tags)`);
    }

    if (filters.query) {
      values.push(`%${filters.query}%`);
      whereClauses.push(`summary ILIKE $${values.length}`);
    }

    values.push(filters.limit);
    const whereSql =
      whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    try {
      const result = await this.pool.query<FactRow>(
        `SELECT fact_id, source_event_id, timestamp, project, source, type, summary, tags, context
         FROM projected_facts
         ${whereSql}
         ORDER BY timestamp DESC, fact_id DESC
         LIMIT $${values.length}`,
        values,
      );

      return result.rows.map(mapFactRow);
    } catch (error) {
      throw new TransientError("Failed to read projected facts from Postgres.", {
        message: databaseMessage(error),
      });
    }
  }

  async rebuildFactsProjection(): Promise<{ rebuilt: number }> {
    let client: PoolClient | undefined;

    try {
      client = await this.pool.connect();
      await client.query("BEGIN");
      await client.query("TRUNCATE TABLE projected_facts");

      const factEvents = await client.query<EventRow>(
        `SELECT event_id, timestamp, project, source, type, content, context
         FROM events
         WHERE type = ANY($1::text[])
         ORDER BY timestamp ASC, event_id ASC`,
        [[...FACT_EVENT_TYPES]],
      );

      for (const row of factEvents.rows) {
        await projectFactFromEvent(client, mapEventRow(row));
      }

      await client.query("COMMIT");
      return {
        rebuilt: factEvents.rowCount ?? factEvents.rows.length,
      };
    } catch (error) {
      if (client) {
        await client.query("ROLLBACK");
      }

      throw new TransientError("Failed to rebuild facts projection in Postgres.", {
        message: databaseMessage(error),
      });
    } finally {
      client?.release();
    }
  }
}
