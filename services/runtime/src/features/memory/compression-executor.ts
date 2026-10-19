import type { StoredEvent } from "../../platform/events/envelope.js";
import { buildEnvelope } from "../../platform/events/envelope.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import {
  listMemoryCompressionCandidates,
  type MemoryCompressionCandidatesInput,
} from "./compression-candidates.js";

const SESSION_BRIEFING_TYPE = "session_briefing";
const SESSION_BRIEFING_MEMORY_KIND = "session_briefing";
/**
 * Marks events emitted by this executor so `isWorkerBriefing` in
 * compression-candidates.ts correctly identifies them as already-compressed.
 * Must match the `WORKER_COMPRESSION_SOURCE` constant in that module.
 */
const WORKER_COMPRESSION_SOURCE = "worker";

/** Maximum chars per compressed briefing content block. */
const MAX_BRIEFING_CHARS = 32_000;

export interface CompressionExecutorInput
  extends Omit<MemoryCompressionCandidatesInput, "eventStore"> {
  readonly storage: StorageAdapter;
}

export interface CompressionResult {
  /** Number of new `session_briefing` events emitted. */
  readonly emitted: number;
  /** Number of candidates that were already fresh (skipped). */
  readonly skipped: number;
  /** Number of candidates that had no uncompressed events (skipped). */
  readonly empty: number;
  /** Event IDs of the newly-emitted briefing events. */
  readonly briefingEventIds: readonly string[];
}

/**
 * Executes memory compression: reads candidates from
 * `listMemoryCompressionCandidates`, and for each candidate with uncompressed
 * events emits a single `session_briefing` event summarizing the span.
 *
 * Rules:
 * - Append-only: source events are never deleted or modified.
 * - Idempotent: re-running over the same span after a briefing was emitted
 *   produces no new briefing (the candidate is `"fresh"`).
 * - v1 summarization: structured concatenation, no LLM call. LLM-assisted
 *   summarization is an intentional follow-up with cost implications.
 */
export async function executeCompression(
  input: CompressionExecutorInput,
): Promise<CompressionResult> {
  const candidatesResp = await listMemoryCompressionCandidates({
    ...input,
    eventStore: input.storage,
  });

  let emitted = 0;
  let skipped = 0;
  let empty = 0;
  const briefingEventIds: string[] = [];

  for (const candidate of candidatesResp.candidates) {
    if (!candidate.compression_recommended) {
      skipped++;
      continue;
    }

    if (candidate.uncompressed_event_ids.length === 0) {
      empty++;
      continue;
    }

    // Fetch the uncompressed source events.
    const sourceEvents = await fetchEventsByIds(
      input.storage,
      candidate.uncompressed_event_ids,
    );

    const content = buildBriefingContent(sourceEvents);
    const windowStart = candidate.latest_briefing?.timestamp
      ?? sourceEvents[0]?.timestamp;
    const windowEnd =
      sourceEvents[sourceEvents.length - 1]?.timestamp ?? new Date().toISOString();

    const briefingPayload: Record<string, unknown> = {
      type: SESSION_BRIEFING_TYPE,
      project: candidatesResp.project,
      ...(candidate.filters.source ? { source: candidate.filters.source } : {}),
      context: {
        memory_kind: SESSION_BRIEFING_MEMORY_KIND,
        compression_source: WORKER_COMPRESSION_SOURCE,
        compressed_event_ids: candidate.uncompressed_event_ids,
        compressed_event_count: candidate.uncompressed_event_ids.length,
        compression_window_start: windowStart ?? null,
        compression_window_end: windowEnd,
        ...(candidate.filters.task_id
          ? { task_id: candidate.filters.task_id }
          : {}),
        ...(candidate.filters.phase ? { phase: candidate.filters.phase } : {}),
        ...(candidate.filters.origin_session_id
          ? { origin_session_id: candidate.filters.origin_session_id }
          : {}),
      },
      summary: content,
    };

    const emittedEvent = await input.storage.append(
      buildEnvelope(briefingPayload),
    );
    briefingEventIds.push(emittedEvent.eventId);
    emitted++;
  }

  return { briefingEventIds, emitted, empty, skipped };
}

function buildBriefingContent(events: readonly StoredEvent[]): string {
  const lines: string[] = ["# Session Briefing (compressed)\n"];

  for (const event of events) {
    const summary =
      typeof (event.context as Record<string, unknown>)?.summary === "string"
        ? ((event.context as Record<string, unknown>).summary as string).trim()
        : event.content?.trim() || "(no content)";

    lines.push(`## ${event.type}: ${event.eventId}`);
    lines.push(`timestamp: ${event.timestamp}`);
    if (event.source) lines.push(`source: ${event.source}`);
    lines.push(summary);
    lines.push("");
  }

  const full = lines.join("\n");
  if (full.length <= MAX_BRIEFING_CHARS) {
    return full;
  }

  return (
    full.slice(0, MAX_BRIEFING_CHARS - 60).trimEnd() +
    "\n\n[truncated: source events exceed briefing size limit]"
  );
}

async function fetchEventsByIds(
  storage: StorageAdapter,
  ids: readonly string[],
): Promise<StoredEvent[]> {
  if (ids.length === 0) return [];

  // Fetch a reasonable scan window — take all recent events and filter.
  // This avoids a per-event fetch; acceptable for v1 batch sizes.
  const scan = await storage.listRecent({ limit: Math.min(ids.length * 4, 2000), projects: null });
  const idSet = new Set(ids);
  return scan.filter((e) => idSet.has(e.eventId));
}
