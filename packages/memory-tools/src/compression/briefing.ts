import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import type { JsonObject } from "@datacore/runtime-contracts/json";
import {
  eventContext,
  eventId,
  eventTimestamp,
} from "../shared/events.ts";
import { MEMORY_EVENT_TYPES, PHASES } from "../shared/memory-vocabulary.ts";
import { stableContentHash } from "../shared/stable-json.ts";
import type { CompressArgs, CompressFilters } from "./types.ts";

export function filterEvents(events: readonly JsonObject[], args: CompressFilters): JsonObject[] {
  const requestedIds = new Set(args.event_id || []);
  const results: JsonObject[] = [];
  for (const event of events) {
    const currentId = eventId(event);
    if (requestedIds.size > 0 && !requestedIds.has(currentId || "")) continue;
    const eventType = readOptionalString(event.type);
    if (!eventType || !MEMORY_EVENT_TYPES.has(eventType)) continue;
    const context = eventContext(event);
    if (args.origin_session_id && context.origin_session_id !== args.origin_session_id) continue;
    if (args.task_id && context.task_id !== args.task_id) continue;
    if (args.phase && context.phase !== args.phase) continue;
    if (args.content_hash && context.content_hash !== args.content_hash) continue;
    if (eventType === "session_briefing" && context.compression_source === "worker") continue;
    results.push(event);
  }
  return results.sort((left, right) => eventTimestamp(left).localeCompare(eventTimestamp(right)));
}

function summarizeEvents(events: readonly JsonObject[], maxItems: number): string {
  if (events.length === 0) {
    return "No source observations matched the compression filters.";
  }
  const lines = ["Compressed memory briefing from Runtime observations:"];
  for (const [index, event] of events.slice(0, maxItems).entries()) {
    let content = (readOptionalString(event.content) || "").replace(/\s+/g, " ").trim();
    if (content.length > 220) {
      content = `${content.slice(0, 217).trimEnd()}...`;
    }
    lines.push(`${index + 1}. ${readOptionalString(event.type) || "event"} ${eventId(event) || "unknown-event"} from ${readOptionalString(event.source) || "unknown-source"}: ${content}`);
  }
  if (events.length > maxItems) {
    lines.push(`... ${events.length - maxItems} additional source observations omitted by summary budget.`);
  }
  return lines.join("\n");
}

export function buildBriefingEvent(events: readonly JsonObject[], args: CompressArgs): JsonObject {
  const summary = args.summary || summarizeEvents(events, args.limit);
  const source = args.output_source;
  const eventIds = events.map(eventId);
  const sourceIds = eventIds.filter((id): id is string => Boolean(id));
  const context: JsonObject = {
    compression_source: "worker",
    content_hash: stableContentHash({ event_ids: eventIds, source, summary }),
    memory_kind: "session_briefing",
    redaction_state: args.redaction_state,
    summary_of_event_ids: sourceIds,
  };
  const lastContext = events.length > 0 ? eventContext(events[events.length - 1]) : {};
  const originClient = args.origin_client || readOptionalString(lastContext.origin_client);
  const originSessionId = args.origin_session_id || readOptionalString(lastContext.origin_session_id);
  const taskId = args.task_id || readOptionalString(lastContext.task_id);
  const phase = args.phase || readOptionalString(lastContext.phase);
  if (originClient) context.origin_client = originClient;
  if (originSessionId) context.origin_session_id = originSessionId;
  if (taskId) context.task_id = taskId;
  if (phase && PHASES.has(phase)) context.phase = phase;
  const event: JsonObject = { source, type: "session_briefing", content: summary, context };
  if (args.project) event.project = args.project;
  return event;
}
