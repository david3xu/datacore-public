import type { PoolClient } from "pg";
import type { StoredEvent } from "../../../platform/events/envelope.js";
import { FACT_EVENT_TYPES, readContextTags } from "./rows.js";

export async function insertEventAndProject(
  client: PoolClient,
  event: StoredEvent,
): Promise<void> {
  await client.query(
    `INSERT INTO events (event_id, timestamp, project, source, type, content, context)
     VALUES ($1::uuid, $2::timestamptz, $3, $4, $5, $6, $7::jsonb)`,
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
  await projectFactFromEvent(client, event);
}

export async function projectFactFromEvent(
  client: PoolClient,
  event: StoredEvent,
): Promise<void> {
  if (!FACT_EVENT_TYPES.has(event.type)) {
    return;
  }

  await client.query(
    `INSERT INTO projected_facts
       (fact_id, source_event_id, timestamp, project, source, type, summary, tags, context)
     VALUES ($1::uuid, $2::uuid, $3::timestamptz, $4, $5, $6, $7, $8::text[], $9::jsonb)
     ON CONFLICT (source_event_id) DO UPDATE
     SET
       timestamp = EXCLUDED.timestamp,
       project = EXCLUDED.project,
       source = EXCLUDED.source,
       type = EXCLUDED.type,
       summary = EXCLUDED.summary,
       tags = EXCLUDED.tags,
       context = EXCLUDED.context`,
    [
      event.eventId,
      event.eventId,
      event.timestamp,
      event.project,
      event.source,
      event.type,
      event.content,
      readContextTags(event.context),
      event.context ? JSON.stringify(event.context) : null,
    ],
  );
}
