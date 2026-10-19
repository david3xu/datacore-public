import {
  readOptionalString,
  readOptionalStringArray,
} from "@datacore/lifecycle-vocabulary";
import type { StoredEvent } from "../../platform/events/envelope.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";

const COMPRESSIBLE_MEMORY_EVENT_TYPES = [
  "conversation",
  "decision",
  "lesson",
  "note",
] as const;

const WORKER_COMPRESSION_SOURCE = "worker";

interface MemoryCompressionCandidateReadModel {
  readonly kind: "runtime_event_scan";
  readonly projection: "derived_in_request";
  readonly source_of_truth: "events";
  readonly scheduler_required: false;
  readonly rebuild_required: false;
}

interface MemoryCompressionLatestBriefing {
  readonly event_id: string;
  readonly source: string;
  readonly summary_of_event_ids: readonly string[];
  readonly summary_of_event_count: number;
  readonly timestamp: string;
}

interface MemoryCompressionCandidate {
  readonly candidate_id: string;
  readonly compression_recommended: boolean;
  readonly event_count: number;
  readonly event_ids: readonly string[];
  readonly filters: {
    readonly memory_kind?: string;
    readonly origin_session_id?: string;
    readonly phase?: string;
    readonly redaction_state?: string;
    readonly source?: string;
    readonly task_id?: string;
    readonly type?: string;
  };
  readonly latest_briefing: MemoryCompressionLatestBriefing | null;
  readonly latest_source_timestamp: string | null;
  readonly reason: "no_source_events" | "no_linked_briefing" | "new_events_since_latest_briefing" | "fresh";
  readonly uncompressed_event_count: number;
  readonly uncompressed_event_ids: readonly string[];
}

export interface MemoryCompressionCandidatesResponse {
  readonly candidates: readonly MemoryCompressionCandidate[];
  readonly count: number;
  readonly filters: {
    readonly memory_kind?: string;
    readonly origin_session_id?: string;
    readonly phase?: string;
    readonly project?: string;
    readonly redaction_state?: string;
    readonly source?: string;
    readonly task_id?: string;
    readonly type?: string;
  };
  readonly project: string;
  readonly read_model: MemoryCompressionCandidateReadModel;
  readonly source_event_count: number;
}

export interface MemoryCompressionCandidatesInput {
  readonly limit: number;
  readonly projectLabel: string;
  readonly projects: readonly string[] | null;
  readonly eventStore: Pick<StorageAdapter, "listRecent">;
  readonly filters: {
    readonly memory_kind?: string;
    readonly origin_session_id?: string;
    readonly phase?: string;
    readonly project?: string;
    readonly redaction_state?: string;
    readonly source?: string;
    readonly task_id?: string;
    readonly type?: string;
  };
}

function isWorkerBriefing(event: StoredEvent): boolean {
  return (
    event.type === "session_briefing"
    && readOptionalString(event.context?.memory_kind) === "session_briefing"
    && readOptionalString(event.context?.compression_source) === WORKER_COMPRESSION_SOURCE
  );
}

function matchesOptionalContextFilter(
  event: StoredEvent,
  key: string,
  expected: string | undefined,
): boolean {
  return !expected || readOptionalString(event.context?.[key]) === expected;
}

function candidateIdFor(eventIds: readonly string[]): string {
  if (eventIds.length === 0) {
    return "memory:none";
  }
  return `memory:${eventIds.join(",")}`;
}

export async function listMemoryCompressionCandidates(
  input: MemoryCompressionCandidatesInput,
): Promise<MemoryCompressionCandidatesResponse> {
  const [sourceBatches, briefingEvents] = await Promise.all([
    Promise.all(
      COMPRESSIBLE_MEMORY_EVENT_TYPES.map((type) =>
        input.eventStore.listRecent({
          limit: input.limit,
          projects: input.projects,
          source: input.filters.source,
          type,
        }),
      ),
    ),
    input.eventStore.listRecent({
      limit: input.limit,
      projects: input.projects,
      type: "session_briefing",
    }),
  ]);

  const sourceEvents = sourceBatches
    .flat()
    .filter((event) =>
      (!input.filters.type || event.type === input.filters.type)
      && matchesOptionalContextFilter(event, "memory_kind", input.filters.memory_kind)
      && matchesOptionalContextFilter(event, "origin_session_id", input.filters.origin_session_id)
      && matchesOptionalContextFilter(event, "phase", input.filters.phase)
      && matchesOptionalContextFilter(event, "redaction_state", input.filters.redaction_state)
      && matchesOptionalContextFilter(event, "task_id", input.filters.task_id),
    )
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));

  const sourceEventIds = sourceEvents.map((event) => event.eventId);
  const sourceEventIdSet = new Set(sourceEventIds);
  const linkedBriefings: { readonly event: StoredEvent; readonly summaryOfEventIds: string[] }[] = [];
  for (const event of briefingEvents) {
    if (!isWorkerBriefing(event)) continue;
    const summaryOfEventIds = readOptionalStringArray(event.context?.summary_of_event_ids)
      .filter((eventId) => sourceEventIdSet.has(eventId));
    if (summaryOfEventIds.length > 0) linkedBriefings.push({ event, summaryOfEventIds });
  }
  linkedBriefings.sort((left, right) => right.event.timestamp.localeCompare(left.event.timestamp));

  const compressedEventIds = new Set<string>();
  for (const briefing of linkedBriefings) {
    for (const eventId of briefing.summaryOfEventIds) compressedEventIds.add(eventId);
  }
  const uncompressedEventIds = sourceEventIds.filter(
    (eventId) => !compressedEventIds.has(eventId),
  );
  const latestBriefingEntry = linkedBriefings[0];
  const latestSourceTimestamp = sourceEvents.at(-1)?.timestamp ?? null;
  const latestBriefing = latestBriefingEntry
    ? {
        event_id: latestBriefingEntry.event.eventId,
        source: latestBriefingEntry.event.source,
        summary_of_event_count: latestBriefingEntry.summaryOfEventIds.length,
        summary_of_event_ids: latestBriefingEntry.summaryOfEventIds,
        timestamp: latestBriefingEntry.event.timestamp,
      }
    : null;

  const reason =
    sourceEvents.length === 0
      ? "no_source_events"
      : !latestBriefing
        ? "no_linked_briefing"
        : uncompressedEventIds.length > 0
          ? "new_events_since_latest_briefing"
          : "fresh";

  const candidate: MemoryCompressionCandidate = {
    candidate_id: candidateIdFor(sourceEventIds),
    compression_recommended: uncompressedEventIds.length > 0,
    event_count: sourceEvents.length,
    event_ids: sourceEventIds,
    filters: {
      memory_kind: input.filters.memory_kind,
      origin_session_id: input.filters.origin_session_id,
      phase: input.filters.phase,
      redaction_state: input.filters.redaction_state,
      source: input.filters.source,
      task_id: input.filters.task_id,
      type: input.filters.type,
    },
    latest_briefing: latestBriefing,
    latest_source_timestamp: latestSourceTimestamp,
    reason,
    uncompressed_event_count: uncompressedEventIds.length,
    uncompressed_event_ids: uncompressedEventIds,
  };

  return {
    candidates: sourceEvents.length > 0 ? [candidate] : [],
    count: sourceEvents.length > 0 ? 1 : 0,
    filters: input.filters,
    project: input.projectLabel,
    read_model: {
      kind: "runtime_event_scan",
      projection: "derived_in_request",
      rebuild_required: false,
      scheduler_required: false,
      source_of_truth: "events",
    },
    source_event_count: sourceEvents.length,
  };
}
