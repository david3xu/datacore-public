import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { ConfigurationError } from "../../platform/errors/index.js";
import {
  normalizeBoundedInteger,
  normalizeQueryTimestamp,
  resolveProjectScope,
  type ProjectScope,
} from "../shared/query.js";
import type { EventListFilters } from "../../adapters/storage/contract.js";
import { LIMIT_DEFAULT, LIMIT_MAX } from "../../platform/contracts/bounds.js";

const MEMORY_RETRIEVAL_EVENT_TYPES = [
  "conversation",
  "decision",
  "lesson",
  "note",
  "session_briefing",
] as const;


export type SearchRetrieval = "events" | "memory";

interface SearchEventsQueryInput {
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

export function normalizeLimit(limit: number | undefined): number {
  return normalizeBoundedInteger(limit, {
    defaultValue: LIMIT_DEFAULT,
    maxValue: LIMIT_MAX,
    parameter: "limit",
  });
}

function normalizeSearchRetrieval(value: string | undefined): SearchRetrieval {
  if (!value) {
    return "events";
  }

  const normalizedValue = value.trim();
  if (!normalizedValue) {
    return "events";
  }

  if (normalizedValue === "events" || normalizedValue === "memory") {
    return normalizedValue;
  }

  throw new ConfigurationError(
    '"retrieval" must be either "events" or "memory".',
    422,
    {
      parameter: "retrieval",
      value,
    },
  );
}


export function buildListEventsFilters(input: {
  readonly limit?: number;
  readonly offset?: number;
  readonly order?: "asc" | "desc";
  readonly projectScope: ProjectScope;
  readonly since?: string;
  readonly source?: string;
  readonly type?: string;
  readonly until?: string;
}): EventListFilters {
  return {
    limit: normalizeLimit(input.limit),
    offset: input.offset,
    order: input.order,
    projects: input.projectScope.projects,
    since: normalizeQueryTimestamp(input.since, "since"),
    source: readOptionalString(input.source),
    type: readOptionalString(input.type),
    until: normalizeQueryTimestamp(input.until, "until"),
  };
}

export function buildMemoryCompressionCandidateFilters(input: {
  readonly memoryKind?: string;
  readonly originSessionId?: string;
  readonly phase?: string;
  readonly project?: string;
  readonly redactionState?: string;
  readonly source?: string;
  readonly taskId?: string;
  readonly type?: string;
}): {
  readonly memory_kind?: string;
  readonly origin_session_id?: string;
  readonly phase?: string;
  readonly project?: string;
  readonly redaction_state?: string;
  readonly source?: string;
  readonly task_id?: string;
  readonly type?: string;
} {
  return {
    memory_kind: readOptionalString(input.memoryKind),
    origin_session_id: readOptionalString(input.originSessionId),
    phase: readOptionalString(input.phase),
    project: readOptionalString(input.project),
    redaction_state: readOptionalString(input.redactionState),
    source: readOptionalString(input.source),
    task_id: readOptionalString(input.taskId),
    type: readOptionalString(input.type),
  };
}

export function buildSearchEventsQuery(input: {
} & SearchEventsQueryInput): {
  readonly limit: number;
  readonly projectScope: ProjectScope;
  readonly query: string;
  readonly retrieval: SearchRetrieval;
  readonly searchFilters: {
    readonly compressionSource?: string;
    readonly eventTypes?: readonly string[];
    readonly limit: number;
    readonly memoryKind?: string;
    readonly originSessionId?: string;
    readonly phase?: string;
    readonly projects: readonly string[] | null;
    readonly source?: string;
    readonly taskId?: string;
    readonly type?: string;
    readonly workerSessionEventId?: string;
  };
} {
  const query = input.query.trim();
  if (!query) {
    throw new ConfigurationError('"q" is required.', 422, {
      parameter: "q",
    });
  }

  const projectScope = resolveProjectScope(input.project);
  const retrieval = normalizeSearchRetrieval(input.retrieval);
  const limit = normalizeLimit(input.limit);
  const eventTypes = retrieval === "memory"
    ? MEMORY_RETRIEVAL_EVENT_TYPES
    : undefined;

  return {
    limit,
    projectScope,
    query,
    retrieval,
    searchFilters: {
      compressionSource: readOptionalString(input.compressionSource),
      eventTypes,
      limit,
      memoryKind: readOptionalString(input.memoryKind),
      originSessionId: readOptionalString(input.originSessionId),
      phase: readOptionalString(input.phase),
      projects: projectScope.projects,
      source: readOptionalString(input.source),
      taskId: readOptionalString(input.taskId),
      type: readOptionalString(input.type),
      workerSessionEventId: readOptionalString(input.workerSessionEventId),
    },
  };
}
