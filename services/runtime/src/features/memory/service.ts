import { buildEnvelope, type StoredEvent } from "../../platform/events/envelope.js";
import {
  applyAuthenticatedWriteContext,
  type AuthenticatedRequestIdentity,
} from "../../platform/identity/index.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import type {
  SearchAdapter,
  SearchResult,
} from "../../adapters/search/contract.js";

import { LIMIT_MAX } from "../../platform/contracts/bounds.js";
import type {
  OptionalProjectionStatus,
  RelevanceProjectionStatusProvider,
} from "./relevance-projection.js";
import {
  listMemoryCompressionCandidates,
  type MemoryCompressionCandidatesResponse,
} from "./compression-candidates.js";
import {
  buildListEventsFilters,
  buildMemoryCompressionCandidateFilters,
  buildSearchEventsQuery,
  normalizeLimit,
  type SearchRetrieval,
} from "./service-queries.js";
import { resolveProjectScope } from "../shared/query.js";

interface ListEventsInput {
  readonly limit?: number;
  readonly offset?: number;
  readonly order?: "asc" | "desc";
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly type?: string;
  readonly until?: string;
}

interface SearchEventsInput {
  readonly compressionSource?: string;
  readonly limit?: number;
  readonly memoryKind?: string;
  readonly originSessionId?: string;
  readonly phase?: string;
  readonly project?: string;
  readonly redactionState?: string;
  readonly query: string;
  readonly retrieval?: string;
  readonly source?: string;
  readonly taskId?: string;
  readonly type?: string;
  readonly workerSessionEventId?: string;
}

interface MemoryCompressionCandidatesInput {
  readonly limit?: number;
  readonly memoryKind?: string;
  readonly originSessionId?: string;
  readonly phase?: string;
  readonly project?: string;
  readonly redactionState?: string;
  readonly source?: string;
  readonly taskId?: string;
  readonly type?: string;
}

interface OptionalRelevanceProjection {
  readonly fallback_read_model: "postgres_fts";
  readonly identity_key: "event_id";
  readonly kind: "semantic_vector";
  readonly required: false;
  readonly rebuild_strategy: "replay_runtime_events";
  readonly source_of_truth: "events";
  readonly status: OptionalProjectionStatus;
}

interface SearchReadModel {
  readonly future_projection: "optional_vector_projection";
  readonly kind: "postgres_fts";
  readonly optional_projection: OptionalRelevanceProjection;
  readonly projection: "events.search_document";
  readonly rebuild_required: false;
  readonly source_of_truth: "events";
}

interface EventsResponse {
  readonly count: number;
  readonly project: string;
  readonly results: readonly StoredEvent[];
}

interface SearchResponse {
  readonly count: number;
  readonly project: string;
  readonly query: string;
  readonly read_model: SearchReadModel;
  readonly retrieval: SearchRetrieval;
  readonly results: readonly SearchResult[];
}

interface IdempotentAppendResult {
  readonly event: StoredEvent;
  readonly inserted: boolean;
}

interface IdempotentAppendStorageAdapter extends StorageAdapter {
  appendIdempotent?(event: StoredEvent): Promise<IdempotentAppendResult>;
}

/**
 * Pre-append invariant callback. Runtime wires this after both
 * MemoryService and TasksService exist so the status-regression guard
 * (originally only enforced by TasksService.updateTask) also runs for
 * direct log_event MCP calls and direct HTTP POST /api/v1/events
 * writes, which both reach storage through MemoryService.appendEvent
 * without going through TasksService.
 *
 * The callback receives the already-built (and schema-validated)
 * StoredEvent and may throw to reject the append. Returning normally
 * lets the append proceed. Implementations must be defensive — if
 * lookup of the existing task fails for any reason (e.g. the event
 * is the first event for that task), the callback should return
 * without throwing.
 *
 * The invariant runs AFTER buildEnvelope (so schema-violating events
 * still fail loud at the envelope layer) and BEFORE eventStore.append
 * (so a rejected event never lands in the store).
 */
export type MemoryServiceEventInvariant = (event: StoredEvent) => Promise<void> | void;

/**
 * Guard for events written by external callers through the generic append
 * surfaces: the log_event MCP tool and HTTP POST /api/v1/events. Runtime
 * wires it to the same TasksService checks start_task, update_task and
 * record_review_verdict run, so a task lifecycle event cannot skip them by
 * arriving through the generic surface (Stage 0b.1 of the codebase
 * remediation plan).
 *
 * Only appendExternalEvent runs it. Internal writers -- TasksService, which
 * has already run the checks, and the legacy migration bridge, which
 * replays historical events -- call appendEvent and are unaffected. The
 * guard runs after buildEnvelope and before the event invariant.
 */
export type MemoryServiceExternalEventGuard = (event: StoredEvent) => Promise<void> | void;

export class MemoryService {
  private eventInvariant: MemoryServiceEventInvariant | undefined;
  private externalEventGuard: MemoryServiceExternalEventGuard | undefined;

  constructor(
    private readonly eventStore: StorageAdapter,
    private readonly searchAdapter: SearchAdapter,
    private readonly relevanceProjection?: RelevanceProjectionStatusProvider,
  ) {}

  /**
   * Attach (or clear) the pre-append invariant callback. Idempotent;
   * overwrites any previously-attached invariant. Pass undefined to
   * disable the invariant.
   */
  setEventInvariant(invariant: MemoryServiceEventInvariant | undefined): void {
    this.eventInvariant = invariant;
  }

  /** Attach (or clear) the guard appendExternalEvent runs. */
  setExternalEventGuard(guard: MemoryServiceExternalEventGuard | undefined): void {
    this.externalEventGuard = guard;
  }

  async appendEvent(
    payload: Record<string, unknown>,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<StoredEvent> {
    const authorizedPayload = identity
      ? applyAuthenticatedWriteContext(payload, identity)
      : payload;
    const event = buildEnvelope(authorizedPayload);
    return await this.appendBuiltEvent(event);
  }

  /**
   * Append on behalf of an external caller of a generic append surface
   * (log_event, POST /api/v1/events). Runs the external event guard, then
   * the same path as appendEvent.
   */
  async appendExternalEvent(
    payload: Record<string, unknown>,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<StoredEvent> {
    const authorizedPayload = identity
      ? applyAuthenticatedWriteContext(payload, identity)
      : payload;
    const event = buildEnvelope(authorizedPayload);
    if (this.externalEventGuard) {
      await this.externalEventGuard(event);
    }
    return await this.appendBuiltEvent(event);
  }

  private async appendBuiltEvent(event: StoredEvent): Promise<StoredEvent> {
    if (this.eventInvariant) {
      await this.eventInvariant(event);
    }
    return await this.eventStore.append(event);
  }

  async appendEventIdempotent(
    payload: Record<string, unknown>,
    eventId: string,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<IdempotentAppendResult> {
    const authorizedPayload = identity
      ? applyAuthenticatedWriteContext(payload, identity)
      : payload;
    const event = buildEnvelope(authorizedPayload, {
      eventId,
    });
    if (this.eventInvariant) {
      await this.eventInvariant(event);
    }
    const idempotentStore = this.eventStore as IdempotentAppendStorageAdapter;

    if (typeof idempotentStore.appendIdempotent === "function") {
      return await idempotentStore.appendIdempotent(event);
    }

    return {
      event: await this.eventStore.append(event),
      inserted: true,
    };
  }

  async listEvents(input: ListEventsInput): Promise<EventsResponse> {
    const projectScope = resolveProjectScope(input.project);
    const filters = buildListEventsFilters({
      limit: input.limit,
      offset: input.offset,
      order: input.order,
      projectScope,
      since: input.since,
      source: input.source,
      type: input.type,
      until: input.until,
    });

    const results = await this.eventStore.listRecent(filters);
    return {
      count: results.length,
      project: projectScope.label,
      results,
    };
  }

  async listMemoryCompressionCandidates(
    input: MemoryCompressionCandidatesInput,
  ): Promise<MemoryCompressionCandidatesResponse> {
    const projectScope = resolveProjectScope(input.project);

    return await listMemoryCompressionCandidates({
      eventStore: this.eventStore,
      filters: buildMemoryCompressionCandidateFilters(input),
      limit: normalizeLimit(input.limit),
      projectLabel: projectScope.label,
      projects: projectScope.projects,
    });
  }

  async searchEvents(input: SearchEventsInput): Promise<SearchResponse> {
    const searchQuery = buildSearchEventsQuery({
      ...input,
    });

    const [results, optionalProjectionStatus] = await Promise.all([
      this.searchAdapter.query(searchQuery.query, searchQuery.searchFilters),
      this.relevanceProjection?.statusFor({
        limit: LIMIT_MAX,
        projects: searchQuery.projectScope.projects,
      }) ?? Promise.resolve("not_configured" as const),
    ]);

    return {
      count: results.length,
      project: searchQuery.projectScope.label,
      query: searchQuery.query,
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
          status: optionalProjectionStatus,
        },
        projection: "events.search_document",
        rebuild_required: false,
        source_of_truth: "events",
      },
      retrieval: searchQuery.retrieval,
      results,
    };
  }
}
