import { readOptionalString } from "@datacore/lifecycle-vocabulary";

import { jsonResponse } from "../helpers.ts";
import { readProjectQuery } from "../query-params.ts";

export function listMemoryCompressionCandidates(defaultProject: string, url: URL): Response {
  const project = readProjectQuery(url, defaultProject);
  const source = readOptionalString(url.searchParams.get("source"));
  const memoryKind = readOptionalString(url.searchParams.get("memory_kind"));
  const redactionState = readOptionalString(url.searchParams.get("redaction_state"));
  const filters = {
    ...(memoryKind ? { memory_kind: memoryKind } : {}),
    project,
    ...(redactionState ? { redaction_state: redactionState } : {}),
    ...(source ? { source } : {}),
  };

  return jsonResponse({
    candidates: [{
      candidate_id: "memory:event-1",
      compression_recommended: true,
      event_count: 1,
      event_ids: ["event-1"],
      filters: {
        ...(memoryKind ? { memory_kind: memoryKind } : {}),
        ...(redactionState ? { redaction_state: redactionState } : {}),
        ...(source ? { source } : {}),
      },
      latest_briefing: null,
      latest_source_timestamp: "2026-05-02T00:00:00.000Z",
      reason: "no_linked_briefing",
      uncompressed_event_count: 1,
      uncompressed_event_ids: ["event-1"],
    }],
    count: 1,
    filters,
    project,
    read_model: {
      kind: "runtime_event_scan",
      projection: "derived_in_request",
      rebuild_required: false,
      scheduler_required: false,
      source_of_truth: "events",
    },
    source_event_count: 1,
  });
}
