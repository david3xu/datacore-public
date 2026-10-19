import type { RuntimeWorkerSessionResponse } from "@datacore/runtime-contracts";

import type {
  RuntimeEventEnvelope,
  RuntimeMemoryCompressionCandidate,
  RuntimeMemoryCompressionCandidates,
  RuntimeTask,
} from "./types.ts";

export interface RuntimeTasksResponse {
  readonly tasks: readonly RuntimeTask[];
}

export interface RuntimeWorkerSessionsResponse {
  readonly sessions: readonly RuntimeWorkerSessionResponse[];
}

export interface RuntimeEventEnvelopeResponse {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly event_id: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}

export interface RuntimeEventsResponse {
  readonly events: readonly RuntimeEventEnvelopeResponse[];
}

interface RuntimeMemoryCompressionLatestBriefingResponse {
  readonly event_id: string;
  readonly source: string;
  readonly summary_of_event_count: number;
  readonly summary_of_event_ids: readonly string[];
  readonly timestamp: string;
}

interface RuntimeMemoryCompressionCandidateResponse {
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
  readonly latest_briefing: RuntimeMemoryCompressionLatestBriefingResponse | null;
  readonly latest_source_timestamp: string | null;
  readonly reason:
    | "no_source_events"
    | "no_linked_briefing"
    | "new_events_since_latest_briefing"
    | "fresh";
  readonly uncompressed_event_count: number;
  readonly uncompressed_event_ids: readonly string[];
}

export interface RuntimeMemoryCompressionCandidatesResponse {
  readonly candidates: readonly RuntimeMemoryCompressionCandidateResponse[];
  readonly count: number;
  readonly project: string;
  readonly source_event_count: number;
}

export function mapEventEnvelope(
  response: RuntimeEventEnvelopeResponse,
): RuntimeEventEnvelope {
  return {
    content: response.content,
    context: response.context,
    eventId: response.event_id,
    project: response.project,
    source: response.source,
    timestamp: response.timestamp,
    type: response.type,
  };
}

function mapMemoryCompressionCandidate(
  response: RuntimeMemoryCompressionCandidateResponse,
): RuntimeMemoryCompressionCandidate {
  return {
    candidateId: response.candidate_id,
    compressionRecommended: response.compression_recommended,
    eventCount: response.event_count,
    eventIds: response.event_ids,
    filters: {
      memoryKind: response.filters.memory_kind,
      originSessionId: response.filters.origin_session_id,
      phase: response.filters.phase,
      redactionState: response.filters.redaction_state,
      source: response.filters.source,
      taskId: response.filters.task_id,
      type: response.filters.type,
    },
    latestBriefing: response.latest_briefing
      ? {
          eventId: response.latest_briefing.event_id,
          source: response.latest_briefing.source,
          summaryOfEventCount: response.latest_briefing.summary_of_event_count,
          summaryOfEventIds: response.latest_briefing.summary_of_event_ids,
          timestamp: response.latest_briefing.timestamp,
        }
      : null,
    latestSourceTimestamp: response.latest_source_timestamp,
    reason: response.reason,
    uncompressedEventCount: response.uncompressed_event_count,
    uncompressedEventIds: response.uncompressed_event_ids,
  };
}

export function mapMemoryCompressionCandidates(
  response: RuntimeMemoryCompressionCandidatesResponse,
): RuntimeMemoryCompressionCandidates {
  return {
    candidates: response.candidates.map(mapMemoryCompressionCandidate),
    count: response.count,
    project: response.project,
    sourceEventCount: response.source_event_count,
  };
}
