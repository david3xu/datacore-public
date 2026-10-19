// Narrow Runtime event-log reads for handoff fields that do not yet
// have a dedicated HTTP projection (open questions, code graph touches).
// GET /api/v1/graph/history accepts project/limit/offset/since/type/source
// but not task_id — code_node/code_edge reads stay on /events until a
// task-scoped graph projection exists (same acceptable-residual class as
// questions).

import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { readContextString, readOptionalString } from "@datacore/lifecycle-vocabulary";

import {
  parseRuntimeHttpJsonBody,
  readWorkerRuntimeHttpJson,
  runtimeBearerHeaders,
  runtimeTarget,
  runtimeTimeoutMs,
} from "./runtime-http.ts";

/** Default scan budget per typed event list (Runtime limit max). */
const HANDOFF_EVENTS_SCAN_LIMIT = 100;

interface RuntimeEventRecord {
  readonly content: string;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly event_id: string;
  readonly project?: string;
  readonly timestamp?: string;
  readonly type: string;
}

interface ListTaskScopedEventsInput {
  readonly limit?: number;
  readonly project: string;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  readonly taskId: string;
  readonly timeoutSeconds: number;
  readonly types: readonly string[];
}

/**
 * Runtime's GET /events responds `{count, events, project}` -- confirmed by the
 * handler, by openapi.yaml's required list, and against a live Runtime. The
 * storage layer's own shape is `.results`, which is almost certainly where the
 * wrong key came from, but it never reaches the wire.
 *
 * Reading `.results` here meant this returned [] on every call against a real
 * Runtime, so files_touched -- one of the arrays the structured handoff exists
 * to carry -- was permanently empty. Because the caller is fail-soft, that
 * degraded silently: no error, no log, the handoff still fired with nothing in
 * it. `.results` is still accepted so a stubbed or older payload keeps working.
 */
function parseEventRecords(bodyText: string): readonly RuntimeEventRecord[] {
  const parsed = parseRuntimeHttpJsonBody(bodyText);
  if (!isJsonObject(parsed)) return [];
  const items = Array.isArray(parsed.events)
    ? parsed.events
    : Array.isArray(parsed.results)
      ? parsed.results
      : undefined;
  if (!items) return [];
  const records: RuntimeEventRecord[] = [];
  for (const item of items) {
    if (!isJsonObject(item)) continue;
    const eventId = readOptionalString(item.event_id);
    const type = readOptionalString(item.type);
    const content = readOptionalString(item.content);
    if (!eventId || !type || content === undefined) continue;
    const context = isJsonObject(item.context) ? item.context : undefined;
    const project = readOptionalString(item.project);
    const timestamp = readOptionalString(item.timestamp);
    records.push({
      content,
      ...(context ? { context } : {}),
      event_id: eventId,
      ...(project ? { project } : {}),
      ...(timestamp ? { timestamp } : {}),
      type,
    });
  }
  return records;
}

async function listRuntimeEvents(input: {
  readonly limit: number;
  readonly project: string;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  readonly timeoutSeconds: number;
  readonly type: string;
}): Promise<readonly RuntimeEventRecord[]> {
  const url = runtimeTarget(input.runtimeUrl, RUNTIME_EVENTS_PATH);
  url.searchParams.set("project", input.project);
  url.searchParams.set("limit", String(input.limit));
  url.searchParams.set("type", input.type);

  try {
    const response = await readWorkerRuntimeHttpJson(url.toString(), {
      headers: runtimeBearerHeaders(input.runtimeToken),
      timeoutMs: runtimeTimeoutMs(input.timeoutSeconds),
    });
    if (response.status !== 200) return [];
    return parseEventRecords(response.bodyText);
  } catch {
    return [];
  }
}

function eventMatchesTask(event: RuntimeEventRecord, taskId: string): boolean {
  return readContextString(event.context, "task_id") === taskId;
}

/**
 * Fetch recent events for the requested types, narrowed to one task.
 * Returns [] on any transport failure.
 */
export async function listTaskScopedEvents(
  input: ListTaskScopedEventsInput,
): Promise<readonly RuntimeEventRecord[]> {
  const limit = input.limit ?? HANDOFF_EVENTS_SCAN_LIMIT;
  const batches = await Promise.all(
    input.types.map((type) =>
      listRuntimeEvents({
        limit,
        project: input.project,
        runtimeToken: input.runtimeToken,
        runtimeUrl: input.runtimeUrl,
        timeoutSeconds: input.timeoutSeconds,
        type,
      }),
    ),
  );

  const merged: RuntimeEventRecord[] = [];
  for (const batch of batches) {
    for (const event of batch) {
      if (eventMatchesTask(event, input.taskId)) {
        merged.push(event);
      }
    }
  }
  return merged;
}
