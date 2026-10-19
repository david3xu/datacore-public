import type { EventContext, StoredEvent } from "../../platform/events/envelope.js";
import {
  isRuntimeWorkerSessionState,
  type RuntimeWorkerSessionState,
} from "@datacore/runtime-contracts/runtime-client-contracts";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { ConfigurationError } from "../../platform/errors/index.js";
import { LIMIT_DEFAULT, LIMIT_MAX } from "../../platform/contracts/bounds.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import { normalizeBoundedInteger } from "../shared/query.js";

const WORKER_SESSION_EVENT_TYPE = "worker_session";
const SESSION_SCAN_MULTIPLIER = 20;
const SESSION_SCAN_MINIMUM = 200;
const SESSION_SCAN_MAXIMUM = 2000;

export type WorkerSessionState = RuntimeWorkerSessionState;

interface WorkerSessionView {
  readonly closedAt?: string;
  readonly eventId: string;
  readonly externalSessionId: string;
  readonly lastResumedAt?: string;
  readonly lastUsedAt: string;
  readonly openedAt: string;
  readonly ownerAgent: string;
  readonly project: string;
  readonly resumeSupported: boolean;
  readonly state: WorkerSessionState;
  readonly taskId?: string;
  readonly tool: string;
  readonly updatedAt: string;
}

interface ListWorkerSessionsInput {
  readonly limit?: number;
  readonly ownerAgent?: string;
  readonly project?: string;
  readonly state?: WorkerSessionState;
  readonly taskId?: string;
  readonly tool?: string;
}

export interface ListWorkerSessionsResult {
  readonly count: number;
  readonly project: string;
  readonly sessions: readonly WorkerSessionView[];
}


function readRequiredString(value: unknown, field: string): string {
  const normalized = readOptionalString(value);
  if (!normalized) {
    throw new ConfigurationError(`Field "${field}" is required.`, 422, {
      field,
    });
  }

  return normalized;
}

function readRequiredBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new ConfigurationError(`Field "${field}" must be boolean.`, 422, {
      field,
    });
  }

  return value;
}

function readWorkerSessionState(value: unknown): WorkerSessionState {
  const normalized = readRequiredString(value, "context.state");
  if (!isRuntimeWorkerSessionState(normalized)) {
    throw new ConfigurationError(
      'Field "context.state" must be one of the published allowed values.',
      422,
      {
        field: "context.state",
      },
    );
  }

  return normalized;
}

function workerSessionKey(project: string, ownerAgent: string, tool: string): string {
  return `${project}:${ownerAgent}:${tool}`;
}

function normalizeProject(project: string | undefined): string {
  const normalized = readOptionalString(project);
  if (!normalized) {
    throw new ConfigurationError('"project" is required.', 422, {
      parameter: "project",
    });
  }

  return normalized;
}

function sessionScanLimit(limit: number): number {
  return Math.min(
    Math.max(limit * SESSION_SCAN_MULTIPLIER, SESSION_SCAN_MINIMUM),
    SESSION_SCAN_MAXIMUM,
  );
}

function sortEventsNewestFirst(left: StoredEvent, right: StoredEvent): number {
  if (left.timestamp !== right.timestamp) {
    return right.timestamp.localeCompare(left.timestamp);
  }

  return right.eventId.localeCompare(left.eventId);
}

function toWorkerSessionView(event: StoredEvent): WorkerSessionView {
  const context = (event.context ?? {}) as EventContext;
  const tool = readRequiredString(context.tool, "context.tool");
  const ownerAgent = readRequiredString(event.source, "source");

  return {
    closedAt: readOptionalString(context.closed_at),
    eventId: event.eventId,
    externalSessionId: readRequiredString(
      context.external_session_id,
      "context.external_session_id",
    ),
    lastResumedAt: readOptionalString(context.last_resumed_at),
    lastUsedAt: readRequiredString(context.last_used_at, "context.last_used_at"),
    openedAt: readRequiredString(context.opened_at, "context.opened_at"),
    ownerAgent,
    project: event.project,
    resumeSupported: readRequiredBoolean(
      context.resume_supported,
      "context.resume_supported",
    ),
    state: readWorkerSessionState(context.state),
    taskId: readOptionalString(context.task_id),
    tool,
    updatedAt: event.timestamp,
  };
}

export class WorkerSessionsService {
  constructor(private readonly eventStore: StorageAdapter) {}

  async listWorkerSessions(
    input: ListWorkerSessionsInput,
  ): Promise<ListWorkerSessionsResult> {
    const project = normalizeProject(input.project);
    const limit = normalizeBoundedInteger(input.limit, {
      defaultValue: LIMIT_DEFAULT,
      maxValue: LIMIT_MAX,
      parameter: "limit",
    });
    const scanLimit = sessionScanLimit(limit);
    const ownerAgent = readOptionalString(input.ownerAgent);
    const tool = readOptionalString(input.tool);
    const taskId = readOptionalString(input.taskId);

    const events = await this.eventStore.listRecent({
      limit: scanLimit,
      projects: [project],
      type: WORKER_SESSION_EVENT_TYPE,
    });

    // Dedup pass: take the newest event per (project, ownerAgent, tool) key.
    // Identity filters (ownerAgent, tool, taskId) are applied here because they
    // describe the session's identity and are stable across its lifecycle.
    // The state filter is intentionally NOT applied here. State changes
    // active -> closed/stale; if filtered before dedup, an older active event
    // would surface as the projected view of a session that has since closed.
    const sessions = new Map<string, WorkerSessionView>();
    for (const event of [...events].sort(sortEventsNewestFirst)) {
      const session = toWorkerSessionView(event);
      if (ownerAgent && session.ownerAgent !== ownerAgent) {
        continue;
      }
      if (tool && session.tool !== tool) {
        continue;
      }
      if (taskId && session.taskId !== taskId) {
        continue;
      }

      const key = workerSessionKey(session.project, session.ownerAgent, session.tool);
      if (sessions.has(key)) {
        continue;
      }

      sessions.set(key, session);
    }

    // Projection-state filter: applied to the latest view of each session, so
    // a session whose newest event is `closed` does not appear under
    // state=active even if an older opening event exists in the log.
    const projected: WorkerSessionView[] = [];
    for (const session of sessions.values()) {
      if (input.state && session.state !== input.state) {
        continue;
      }
      projected.push(session);
      if (projected.length >= limit) {
        break;
      }
    }

    return {
      count: projected.length,
      project,
      sessions: projected,
    };
  }
}
