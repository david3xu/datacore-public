import type { Pool } from "pg";
import { formatPostgresTimestamp } from "../../shared/postgres-time.js";
import type { PostgresEventRow } from "../../shared/postgres-events.js";
import { databaseMessage } from "../../shared/postgres-errors.js";

import type {
  SearchAdapter,
  SearchQueryFilters,
  SearchResult,
} from "../contract.js";
import { TransientError } from "../../../platform/errors/index.js";

interface SearchRow extends PostgresEventRow {
  readonly rank: number | string;
  readonly snippet: string;
}

function toNumber(value: number | string): number {
  return typeof value === "number" ? value : Number.parseFloat(value);
}

export class PostgresSearchAdapter implements SearchAdapter {
  constructor(private readonly pool: Pool) {}

  async query(
    queryText: string,
    filters: SearchQueryFilters,
  ): Promise<SearchResult[]> {
    const values: unknown[] = [queryText];
    const whereClauses = [
      `search_document @@ websearch_to_tsquery('simple', $1)`,
    ];

    if (filters.projects) {
      values.push(filters.projects);
      whereClauses.push(`project = ANY($${values.length}::text[])`);
    }

    if (filters.source) {
      values.push(filters.source);
      whereClauses.push(`source = $${values.length}`);
    }

    if (filters.type) {
      values.push(filters.type);
      whereClauses.push(`type = $${values.length}`);
    }

    if (filters.eventTypes && filters.eventTypes.length > 0) {
      values.push(filters.eventTypes);
      whereClauses.push(`type = ANY($${values.length}::text[])`);
    }

    const contextFilters: Array<[string, string | undefined]> = [
      ["memory_kind", filters.memoryKind],
      ["origin_session_id", filters.originSessionId],
      ["task_id", filters.taskId],
      ["phase", filters.phase],
      ["worker_session_event_id", filters.workerSessionEventId],
      ["compression_source", filters.compressionSource],
    ];

    for (const [field, value] of contextFilters) {
      if (!value) {
        continue;
      }
      values.push(value);
      whereClauses.push(`BTRIM(context->>'${field}') = $${values.length}`);
    }

    values.push(filters.limit);

    try {
      const result = await this.pool.query<SearchRow>(
        `SELECT
            event_id,
            timestamp,
            project,
            source,
            type,
            content,
            context,
            ts_rank_cd(
              search_document,
              websearch_to_tsquery('simple', $1)
            ) AS rank,
            ts_headline(
              'simple',
              content,
              websearch_to_tsquery('simple', $1),
              'StartSel=<mark>, StopSel=</mark>, MaxFragments=2, MaxWords=12, MinWords=4, FragmentDelimiter= … '
            ) AS snippet
         FROM events
         WHERE ${whereClauses.join(" AND ")}
         ORDER BY rank DESC, timestamp DESC
         LIMIT $${values.length}`,
        values,
      );

      return result.rows.map((row) => ({
        content: row.content,
        context: row.context ?? undefined,
        eventId: row.event_id,
        project: row.project,
        rank: toNumber(row.rank),
        snippet: row.snippet,
        source: row.source,
        timestamp: formatPostgresTimestamp(row.timestamp),
        type: row.type,
      }));
    } catch (error) {
      throw new TransientError("Failed to query Postgres FTS.", {
        message: databaseMessage(error),
      });
    }
  }

  async healthcheck(): Promise<{ detail?: string; healthy: boolean }> {
    try {
      await this.pool.query(
        `SELECT 1
           FROM events
          WHERE search_document @@ websearch_to_tsquery('simple', 'probe')
          LIMIT 1`,
      );
      return { healthy: true };
    } catch (error) {
      return {
        detail: databaseMessage(error),
        healthy: false,
      };
    }
  }
}
