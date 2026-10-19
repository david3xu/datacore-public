import type { StoredEvent } from "../../platform/events/envelope.js";
import { jsonResponse, readJsonObject } from "../../platform/http/index.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import { parseOptionalIntegerQueryParameter } from "../shared/query.js";
import type { MemoryService } from "./service.js";

export function toApiEnvelope(event: StoredEvent): Record<string, unknown> {
  return {
    content: event.content,
    context: event.context,
    event_id: event.eventId,
    project: event.project,
    source: event.source,
    timestamp: event.timestamp,
    type: event.type,
  };
}

export async function handleCreateEvent(
  request: Request,
  memoryService: MemoryService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  const payload = await readJsonObject(request);
  const event = await memoryService.appendExternalEvent(payload, identity);
  return jsonResponse(toApiEnvelope(event), 201);
}

export async function handleListEvents(
  request: Request,
  memoryService: MemoryService,
): Promise<Response> {
  const url = new URL(request.url);
  const events = await memoryService.listEvents({
    limit: parseOptionalIntegerQueryParameter(
      url.searchParams.get("limit"),
      "limit",
    ),
    project: url.searchParams.get("project") ?? undefined,
    since: url.searchParams.get("since") ?? undefined,
    source: url.searchParams.get("source") ?? undefined,
    type: url.searchParams.get("type") ?? undefined,
    until: url.searchParams.get("until") ?? undefined,
  });

  return jsonResponse({
    count: events.count,
    events: events.results.map(toApiEnvelope),
    project: events.project,
  });
}

export async function handleMemoryCompressionCandidates(
  request: Request,
  memoryService: MemoryService,
): Promise<Response> {
  const url = new URL(request.url);
  const result = await memoryService.listMemoryCompressionCandidates({
    limit: parseOptionalIntegerQueryParameter(
      url.searchParams.get("limit"),
      "limit",
    ),
    memoryKind: url.searchParams.get("memory_kind") ?? undefined,
    originSessionId: url.searchParams.get("origin_session_id") ?? undefined,
    phase: url.searchParams.get("phase") ?? undefined,
    project: url.searchParams.get("project") ?? undefined,
    redactionState: url.searchParams.get("redaction_state") ?? undefined,
    source: url.searchParams.get("source") ?? undefined,
    taskId: url.searchParams.get("task_id") ?? undefined,
    type: url.searchParams.get("type") ?? undefined,
  });

  return jsonResponse(result);
}

export async function handleSearchEvents(
  request: Request,
  memoryService: MemoryService,
): Promise<Response> {
  const url = new URL(request.url);
  const results = await memoryService.searchEvents({
    compressionSource: url.searchParams.get("compression_source") ?? undefined,
    limit: parseOptionalIntegerQueryParameter(
      url.searchParams.get("limit"),
      "limit",
    ),
    memoryKind: url.searchParams.get("memory_kind") ?? undefined,
    originSessionId: url.searchParams.get("origin_session_id") ?? undefined,
    phase: url.searchParams.get("phase") ?? undefined,
    project: url.searchParams.get("project") ?? undefined,
    query: url.searchParams.get("q") ?? "",
    retrieval: url.searchParams.get("retrieval") ?? undefined,
    source: url.searchParams.get("source") ?? undefined,
    taskId: url.searchParams.get("task_id") ?? undefined,
    type: url.searchParams.get("type") ?? undefined,
    workerSessionEventId: url.searchParams.get("worker_session_event_id") ?? undefined,
  });

  return jsonResponse(results);
}
