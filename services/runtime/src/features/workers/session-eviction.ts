import type { StorageAdapter } from "../../adapters/storage/contract.js";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { buildEnvelope } from "../../platform/events/envelope.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import { isStale } from "./liveness.js";

const WORKER_SESSION_EVENT_TYPE = "worker_session";
const RETENTION_ENV_KEY = "DATACORE_WORKER_SESSION_RETENTION_DAYS";

/**
 * Options for the stale-session eviction pass. The retention window MUST be
 * provided via environment variable — there is no hardcoded default. Callers
 * must resolve the env var before constructing options.
 */
export interface SessionEvictionOptions {
  /** Scan at most this many raw worker_session events. Defaults to 2000. */
  readonly scanLimit?: number;
  /** Number of days after which an inactive session is considered stale. */
  readonly retentionDays: number;
}

/**
 * Reads and validates `DATACORE_WORKER_SESSION_RETENTION_DAYS` from the
 * given env. Throws a ConfigurationError if the variable is absent or invalid.
 * Call this before `evictStaleSessions` so callers fail-fast at startup.
 */
export function readRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[RETENTION_ENV_KEY]?.trim();
  if (!raw) {
    throw new ConfigurationError(
      `${RETENTION_ENV_KEY} is required for session eviction. ` +
        "Set it explicitly — there is no fallback default.",
      500,
      { key: RETENTION_ENV_KEY },
    );
  }

  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value < 1 || String(value) !== raw) {
    throw new ConfigurationError(
      `${RETENTION_ENV_KEY} must be a positive integer (days).`,
      500,
      { key: RETENTION_ENV_KEY, value: raw },
    );
  }

  return value;
}

export interface EvictionResult {
  /** Number of stale sessions detected and closed. */
  readonly evicted: number;
  /** Event IDs of the sessions that were evicted. */
  readonly evictedSessionEventIds: readonly string[];
  /** Number of sessions scanned (after dedup). */
  readonly scanned: number;
}

/**
 * Evicts stale worker sessions by appending a `worker_session` close event
 * for each session whose `last_used_at` exceeds the retention window.
 *
 * Rules:
 * - Append-only: source events are never deleted or modified.
 * - Idempotent: already-closed sessions are skipped.
 * - The retention window is strictly from options — no internal fallback.
 */
export async function evictStaleSessions(
  storage: StorageAdapter,
  options: SessionEvictionOptions,
  now: Date = new Date(),
): Promise<EvictionResult> {
  const scanLimit = options.scanLimit ?? 2000;
  const staleAfterSeconds = options.retentionDays * 86_400;

  // Fetch all recent worker_session events across all projects.
  const events = await storage.listRecent({
    limit: scanLimit,
    projects: null,
    type: WORKER_SESSION_EVENT_TYPE,
  });

  // Dedup: keep newest event per (project, source, tool) key.
  type SessionKey = string;
  const latestByKey = new Map<
    SessionKey,
    {
      readonly eventId: string;
      readonly project: string;
      readonly source: string;
      readonly tool: string;
      readonly state: string;
      readonly lastUsedAt: string;
      readonly externalSessionId: string;
      readonly openedAt: string;
      readonly resumeSupported: boolean;
    }
  >();

  for (const event of events) {
    const context = (event.context ?? {}) as Record<string, unknown>;
    const tool = readOptionalString(context.tool) ?? null;
    const state = readOptionalString(context.state) ?? null;
    const lastUsedAt = readOptionalString(context.last_used_at) ?? null;
    const externalSessionId = readOptionalString(context.external_session_id) ?? null;
    const openedAt = readOptionalString(context.opened_at) ?? null;
    const resumeSupported =
      typeof context.resume_supported === "boolean"
        ? context.resume_supported
        : null;

    if (
      !tool ||
      !state ||
      !lastUsedAt ||
      !externalSessionId ||
      !openedAt ||
      resumeSupported === null
    ) {
      continue;
    }

    const key: SessionKey = `${event.project}:${event.source}:${tool}`;
    if (!latestByKey.has(key)) {
      latestByKey.set(key, {
        eventId: event.eventId,
        project: event.project,
        source: event.source,
        tool,
        state,
        lastUsedAt,
        externalSessionId,
        openedAt,
        resumeSupported,
      });
    }
  }

  const evictedSessionEventIds: string[] = [];

  for (const session of latestByKey.values()) {
    // Skip already-closed sessions.
    if (session.state === "closed") {
      continue;
    }

    if (!isStale(session.lastUsedAt, staleAfterSeconds, now)) {
      continue;
    }

    // Emit a close event. Append-only — does not touch the original event.
    const closePayload: Record<string, unknown> = {
      type: WORKER_SESSION_EVENT_TYPE,
      project: session.project,
      source: session.source,
      content: `session closed by eviction (stale-retention): ${session.eventId}`,
      context: {
        tool: session.tool,
        state: "closed",
        external_session_id: session.externalSessionId,
        last_used_at: session.lastUsedAt,
        opened_at: session.openedAt,
        resume_supported: session.resumeSupported,
        eviction_reason: "stale-retention",
        evicted_session_event_id: session.eventId,
        closed_at: now.toISOString(),
      },
    };

    await storage.append(buildEnvelope(closePayload));
    evictedSessionEventIds.push(session.eventId);
  }

  return {
    evicted: evictedSessionEventIds.length,
    evictedSessionEventIds,
    scanned: latestByKey.size,
  };
}
