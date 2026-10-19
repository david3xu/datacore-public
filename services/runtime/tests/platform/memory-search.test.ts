import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import type {
  EventListFilters,
  StorageAdapter,
} from "../../src/adapters/storage/contract.ts";
import type {
  SearchAdapter,
  SearchQueryFilters,
  SearchResult,
} from "../../src/adapters/search/contract.ts";
import {
  handleMemoryCompressionCandidates,
  handleSearchEvents,
} from "../../src/features/memory/handlers.ts";
import { MemoryService } from "../../src/features/memory/service.ts";
import {
  FileRelevanceProjectionStatusProvider,
  buildRelevanceProjectionManifest,
  type RelevanceProjectionStatusInput,
  type RelevanceProjectionStatusProvider,
} from "../../src/features/memory/relevance-projection.ts";
import type { StoredEvent } from "../../src/platform/events/envelope.ts";

const workerSessionEventId = "123e4567-e89b-12d3-a456-426614174099";


class StubProjectionStatusProvider implements RelevanceProjectionStatusProvider {
  readonly calls: RelevanceProjectionStatusInput[] = [];

  constructor(private readonly status: "ready" | "rebuild_required") {}

  async statusFor(input: RelevanceProjectionStatusInput): Promise<"ready" | "rebuild_required"> {
    this.calls.push(input);
    return this.status;
  }
}

class CapturingSearchAdapter implements SearchAdapter {
  readonly calls: Array<{
    readonly queryText: string;
    readonly filters: SearchQueryFilters;
  }> = [];

  async query(
    queryText: string,
    filters: SearchQueryFilters,
  ): Promise<SearchResult[]> {
    this.calls.push({ queryText, filters });
    return [
      {
        content: "Retry memory observation for checkout task.",
        context: {
          compression_source: "adapter",
          memory_kind: "observation",
          origin_session_id: "session-1",
          phase: "implementation",
          redaction_state: "redacted",
          task_id: "task-1",
          worker_session_event_id: workerSessionEventId,
        },
        eventId: "123e4567-e89b-12d3-a456-426614174010",
        project: "datacore",
        rank: 0.75,
        snippet: "<mark>Retry</mark> memory observation",
        source: "claude-code",
        timestamp: "2026-05-02T00:00:00.000Z",
        type: "note",
      },
    ];
  }

  async healthcheck(): Promise<{ detail?: string; healthy: boolean }> {
    return { healthy: true };
  }
}

function createService(
  adapter: SearchAdapter,
  projection?: RelevanceProjectionStatusProvider,
): MemoryService {
  return new MemoryService(
    {} as StorageAdapter,
    adapter,
    projection,
  );
}

function createStoredEvent(input: {
  readonly content?: string;
  readonly context?: StoredEvent["context"];
  readonly eventId: string;
  readonly project?: string;
  readonly source?: string;
  readonly timestamp: string;
  readonly type: string;
}): StoredEvent {
  return {
    content: input.content ?? `content for ${input.eventId}`,
    context: input.context,
    eventId: input.eventId,
    project: input.project ?? "datacore",
    source: input.source ?? "claude-code",
    timestamp: input.timestamp,
    type: input.type,
  };
}

function createMemoryServiceWithEvents(events: readonly StoredEvent[]): MemoryService {
  const storage = {
    listRecent: async (filters: EventListFilters): Promise<StoredEvent[]> =>
      events
        .filter((event) => {
          const projectMatches = filters.projects === null
            || filters.projects.includes(event.project);
          const sourceMatches = !filters.source || event.source === filters.source;
          const typeMatches = !filters.type || event.type === filters.type;
          return projectMatches && sourceMatches && typeMatches;
        })
        .sort((left, right) => right.timestamp.localeCompare(left.timestamp))
        .slice(0, filters.limit),
  } as StorageAdapter;

  return new MemoryService(storage, {} as SearchAdapter);
}

describe("memory search relevance filters", () => {
  test("passes memory-context filters through Runtime search", async () => {
    const adapter = new CapturingSearchAdapter();
    const service = createService(adapter);

    const result = await service.searchEvents({
      compressionSource: " worker ",
      limit: 7,
      memoryKind: " observation ",
      originSessionId: " session-1 ",
      phase: " implementation ",
      project: " datacore, platform ",
      query: " retry memory ",
      source: " claude-code ",
      taskId: " task-1 ",
      type: " note ",
      workerSessionEventId: ` ${workerSessionEventId} `,
    });

    expect(result.count).toBe(1);
    expect(result.project).toBe("datacore,platform");
    expect(result.query).toBe("retry memory");
    expect(result.retrieval).toBe("events");
    expect(result.read_model).toEqual({
      future_projection: "optional_vector_projection",
      kind: "postgres_fts",
      optional_projection: {
        fallback_read_model: "postgres_fts",
        identity_key: "event_id",
        kind: "semantic_vector",
        required: false,
        rebuild_strategy: "replay_runtime_events",
        source_of_truth: "events",
        status: "not_configured",
      },
      projection: "events.search_document",
      rebuild_required: false,
      source_of_truth: "events",
    });
    expect(result.results[0]?.eventId).toBe(
      "123e4567-e89b-12d3-a456-426614174010",
    );
    expect(result.results[0]?.context?.memory_kind).toBe("observation");
    expect(adapter.calls).toHaveLength(1);
    expect(adapter.calls[0]).toEqual({
      queryText: "retry memory",
      filters: {
        compressionSource: "worker",
        limit: 7,
        memoryKind: "observation",
        originSessionId: "session-1",
        phase: "implementation",
        projects: ["datacore", "platform"],
        source: "claude-code",
        taskId: "task-1",
        type: "note",
        workerSessionEventId,
      },
    });
  });

  test("keeps wildcard memory retrieval as a read model over Runtime events", async () => {
    const adapter = new CapturingSearchAdapter();
    const service = createService(adapter);

    const result = await service.searchEvents({
      memoryKind: "session_briefing",
      project: "*",
      query: "briefing",
      retrieval: "memory",
    });

    expect(result.retrieval).toBe("memory");
    expect(result.read_model.optional_projection).toEqual({
      fallback_read_model: "postgres_fts",
      identity_key: "event_id",
      kind: "semantic_vector",
      required: false,
      rebuild_strategy: "replay_runtime_events",
      source_of_truth: "events",
      status: "not_configured",
    });
    expect(adapter.calls[0]?.filters.projects).toBeNull();
    expect(adapter.calls[0]?.filters.eventTypes).toEqual([
      "conversation",
      "decision",
      "lesson",
      "note",
      "session_briefing",
    ]);
    expect(adapter.calls[0]?.filters.memoryKind).toBe("session_briefing");
  });

  test("reports configured projection status while still using Postgres FTS fallback", async () => {
    const adapter = new CapturingSearchAdapter();
    const projection = new StubProjectionStatusProvider("ready");
    const service = createService(adapter, projection);

    const result = await service.searchEvents({
      project: "datacore",
      query: "retry",
      retrieval: "memory",
    });

    expect(result.read_model.kind).toBe("postgres_fts");
    expect(result.read_model.optional_projection.status).toBe("ready");
    expect(result.results[0]?.eventId).toBe("123e4567-e89b-12d3-a456-426614174010");
    expect(adapter.calls).toHaveLength(1);
    expect(projection.calls).toEqual([
      {
        limit: 100,
        projects: ["datacore"],
      },
    ]);
  });

  test("HTTP search handler accepts snake-case memory filters", async () => {
    const calls: unknown[] = [];
    const service = {
      searchEvents: async (input: unknown) => {
        calls.push(input);
        return {
          count: 0,
          project: "datacore",
          query: "retry",
          read_model: {
            future_projection: "optional_vector_projection",
            kind: "postgres_fts",
            optional_projection: {
              fallback_read_model: "postgres_fts",
              identity_key: "event_id",
              kind: "semantic_vector",
              required: false,
              rebuild_strategy: "replay_runtime_events",
              source_of_truth: "events",
              status: "not_configured",
            },
            projection: "events.search_document",
            rebuild_required: false,
            source_of_truth: "events",
          },
          retrieval: "memory",
          results: [],
        };
      },
    } as MemoryService;

    const response = await handleSearchEvents(
      new Request(
        `http://runtime.test/api/v1/search?q=retry&project=datacore&retrieval=memory&limit=3&source=claude-code&type=note&memory_kind=observation&origin_session_id=session-1&task_id=task-1&phase=implementation&worker_session_event_id=${workerSessionEventId}&compression_source=worker`,
      ),
      service,
    );

    expect(response.status).toBe(200);
    expect(calls[0]).toEqual({
      compressionSource: "worker",
      limit: 3,
      memoryKind: "observation",
      originSessionId: "session-1",
      phase: "implementation",
      project: "datacore",
      query: "retry",
      retrieval: "memory",
      source: "claude-code",
      taskId: "task-1",
      type: "note",
      workerSessionEventId,
    });
  });
});

describe("memory compression candidate read model", () => {
  const firstEventId = "123e4567-e89b-12d3-a456-426614174101";
  const secondEventId = "123e4567-e89b-12d3-a456-426614174102";
  const thirdEventId = "123e4567-e89b-12d3-a456-426614174103";
  const briefingEventId = "123e4567-e89b-12d3-a456-426614174201";

  test("recommends compression for matching uncompressed Runtime events", async () => {
    const service = createMemoryServiceWithEvents([
      createStoredEvent({
        context: {
          memory_kind: "observation",
          origin_session_id: "session-1",
          phase: "implementation",
          redaction_state: "redacted",
          task_id: "task-1",
        },
        eventId: firstEventId,
        timestamp: "2026-05-02T01:00:00.000Z",
        type: "conversation",
      }),
      createStoredEvent({
        context: {
          memory_kind: "observation",
          origin_session_id: "session-1",
          phase: "implementation",
          redaction_state: "redacted",
          task_id: "task-1",
        },
        eventId: secondEventId,
        timestamp: "2026-05-02T01:05:00.000Z",
        type: "note",
      }),
      createStoredEvent({
        context: {
          memory_kind: "observation",
          origin_session_id: "session-2",
          phase: "implementation",
          redaction_state: "raw",
          task_id: "task-2",
        },
        eventId: thirdEventId,
        timestamp: "2026-05-02T01:10:00.000Z",
        type: "note",
      }),
    ]);

    const result = await service.listMemoryCompressionCandidates({
      memoryKind: " observation ",
      originSessionId: " session-1 ",
      phase: " implementation ",
      project: " datacore ",
      redactionState: " redacted ",
      source: " claude-code ",
      taskId: " task-1 ",
    });

    expect(result).toMatchObject({
      count: 1,
      filters: {
        memory_kind: "observation",
        origin_session_id: "session-1",
        phase: "implementation",
        project: "datacore",
        redaction_state: "redacted",
        source: "claude-code",
        task_id: "task-1",
      },
      project: "datacore",
      read_model: {
        kind: "runtime_event_scan",
        projection: "derived_in_request",
        rebuild_required: false,
        scheduler_required: false,
        source_of_truth: "events",
      },
      source_event_count: 2,
    });
    expect(result.candidates[0]).toMatchObject({
      compression_recommended: true,
      event_count: 2,
      event_ids: [firstEventId, secondEventId],
      latest_briefing: null,
      latest_source_timestamp: "2026-05-02T01:05:00.000Z",
      reason: "no_linked_briefing",
      uncompressed_event_count: 2,
      uncompressed_event_ids: [firstEventId, secondEventId],
    });
  });

  test("reports only new source events after a linked worker briefing", async () => {
    const service = createMemoryServiceWithEvents([
      createStoredEvent({
        context: {
          memory_kind: "observation",
          origin_session_id: "session-1",
        },
        eventId: firstEventId,
        timestamp: "2026-05-02T01:00:00.000Z",
        type: "conversation",
      }),
      createStoredEvent({
        context: {
          memory_kind: "session_briefing",
          compression_source: "worker",
          origin_session_id: "session-1",
          summary_of_event_ids: [firstEventId],
        },
        eventId: briefingEventId,
        timestamp: "2026-05-02T01:03:00.000Z",
        type: "session_briefing",
      }),
      createStoredEvent({
        context: {
          memory_kind: "observation",
          origin_session_id: "session-1",
        },
        eventId: secondEventId,
        timestamp: "2026-05-02T01:05:00.000Z",
        type: "note",
      }),
    ]);

    const result = await service.listMemoryCompressionCandidates({
      memoryKind: "observation",
      originSessionId: "session-1",
      project: "datacore",
    });

    expect(result.count).toBe(1);
    expect(result.candidates[0]).toMatchObject({
      compression_recommended: true,
      event_ids: [firstEventId, secondEventId],
      latest_briefing: {
        event_id: briefingEventId,
        source: "claude-code",
        summary_of_event_count: 1,
        summary_of_event_ids: [firstEventId],
        timestamp: "2026-05-02T01:03:00.000Z",
      },
      reason: "new_events_since_latest_briefing",
      uncompressed_event_count: 1,
      uncompressed_event_ids: [secondEventId],
    });
  });

  test("marks a candidate fresh when worker briefings cover every source event", async () => {
    const service = createMemoryServiceWithEvents([
      createStoredEvent({
        context: { memory_kind: "observation", origin_session_id: "session-1" },
        eventId: firstEventId,
        timestamp: "2026-05-02T01:00:00.000Z",
        type: "conversation",
      }),
      createStoredEvent({
        context: { memory_kind: "observation", origin_session_id: "session-1" },
        eventId: secondEventId,
        timestamp: "2026-05-02T01:05:00.000Z",
        type: "note",
      }),
      createStoredEvent({
        context: {
          memory_kind: "session_briefing",
          compression_source: "worker",
          origin_session_id: "session-1",
          summary_of_event_ids: [firstEventId, secondEventId],
        },
        eventId: briefingEventId,
        timestamp: "2026-05-02T01:10:00.000Z",
        type: "session_briefing",
      }),
    ]);

    const result = await service.listMemoryCompressionCandidates({
      memoryKind: "observation",
      originSessionId: "session-1",
      project: "datacore",
    });

    expect(result.candidates[0]).toMatchObject({
      compression_recommended: false,
      reason: "fresh",
      uncompressed_event_count: 0,
      uncompressed_event_ids: [],
    });
  });

  test("HTTP candidate handler accepts snake-case filters", async () => {
    const calls: unknown[] = [];
    const service = {
      listMemoryCompressionCandidates: async (input: unknown) => {
        calls.push(input);
        return {
          candidates: [],
          count: 0,
          filters: {},
          project: "datacore",
          read_model: {
            kind: "runtime_event_scan",
            projection: "derived_in_request",
            rebuild_required: false,
            scheduler_required: false,
            source_of_truth: "events",
          },
          source_event_count: 0,
        };
      },
    } as MemoryService;

    const response = await handleMemoryCompressionCandidates(
      new Request(
        "http://runtime.test/api/v1/memory/compression-candidates?project=datacore&limit=3&source=claude-code&type=note&memory_kind=observation&origin_session_id=session-1&task_id=task-1&phase=implementation&redaction_state=redacted",
      ),
      service,
    );

    expect(response.status).toBe(200);
    expect(calls[0]).toEqual({
      limit: 3,
      memoryKind: "observation",
      originSessionId: "session-1",
      phase: "implementation",
      project: "datacore",
      redactionState: "redacted",
      source: "claude-code",
      taskId: "task-1",
      type: "note",
    });
  });
});



describe("optional relevance projection status provider", () => {
  const event = createStoredEvent({
    content: "projection source memory",
    context: { memory_kind: "observation" },
    eventId: "123e4567-e89b-12d3-a456-426614174301",
    timestamp: "2026-05-02T02:00:00.000Z",
    type: "note",
  });

  function createProjectionStorage(events: readonly StoredEvent[]): Pick<StorageAdapter, "listRecent"> {
    return {
      listRecent: async (filters: EventListFilters): Promise<StoredEvent[]> =>
        events
          .filter((candidate) =>
            (filters.projects === null || filters.projects.includes(candidate.project))
            && (!filters.type || candidate.type === filters.type),
          )
          .sort((left, right) => right.timestamp.localeCompare(left.timestamp))
          .slice(0, filters.limit),
    };
  }

  test("returns ready when the manifest matches Runtime event truth", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "datacore-projection-"));
    try {
      const manifestPath = join(tempDir, "projection.json");
      writeFileSync(
        manifestPath,
        `${JSON.stringify(buildRelevanceProjectionManifest([event]), null, 2)}
`,
        "utf8",
      );
      const provider = new FileRelevanceProjectionStatusProvider(
        createProjectionStorage([event]),
        manifestPath,
      );

      await expect(provider.statusFor({ projects: ["datacore"] })).resolves.toBe("ready");
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  test("returns rebuild_required when Runtime events drift from the manifest", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "datacore-projection-"));
    try {
      const manifestPath = join(tempDir, "projection.json");
      writeFileSync(
        manifestPath,
        `${JSON.stringify(buildRelevanceProjectionManifest([event]), null, 2)}
`,
        "utf8",
      );
      const driftedEvent = {
        ...event,
        content: "projection source memory changed",
      };
      const provider = new FileRelevanceProjectionStatusProvider(
        createProjectionStorage([driftedEvent]),
        manifestPath,
      );

      await expect(provider.statusFor({ projects: ["datacore"] })).resolves.toBe("rebuild_required");
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});
