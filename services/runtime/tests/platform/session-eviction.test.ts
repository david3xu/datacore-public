import { describe, expect, test } from "bun:test";

import type {
  ClaimTaskLeaseInput,
  CreateAgentRecordInput,
  EventListFilters,
  FactListFilters,
  ProjectedFact,
  StoredAgentCredential,
  StoredAgentRecord,
  TaskHistoryFilters,
  TaskHistoryScanResult,
  TaskLeaseRecord,
} from "../../src/adapters/storage/contract.ts";
import type { StorageAdapter } from "../../src/adapters/storage/contract.ts";
import { buildEnvelope, type StoredEvent } from "../../src/platform/events/envelope.ts";
import { isDatacoreError } from "../../src/platform/errors/index.ts";
import {
  evictStaleSessions,
  readRetentionDays,
} from "../../src/features/workers/session-eviction.ts";

const RETENTION_ENV_KEY = "DATACORE_WORKER_SESSION_RETENTION_DAYS";

class InMemoryStorage implements StorageAdapter {
  readonly events: StoredEvent[] = [];

  async init(): Promise<void> {}

  async append(event: StoredEvent): Promise<StoredEvent> {
    this.events.push(event);
    return event;
  }

  async listRecent(filters: EventListFilters): Promise<StoredEvent[]> {
    return [...this.events]
      .filter((event) => {
        if (filters.type && event.type !== filters.type) return false;
        if (filters.projects && !filters.projects.includes(event.project)) return false;
        if (filters.source && event.source !== filters.source) return false;
        return true;
      })
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, filters.limit);
  }

  async healthcheck() { return { healthy: true }; }
  async eventCount() { return this.events.length; }
  async projectedFactCount() { return 0; }
  async listTaskHistory(_filters: TaskHistoryFilters): Promise<TaskHistoryScanResult> {
    throw new Error("not used in session-eviction tests");
  }
  async listFacts(_filters: FactListFilters): Promise<ProjectedFact[]> {
    throw new Error("not used in session-eviction tests");
  }
  async rebuildFactsProjection() { throw new Error("not used"); }
  async findActiveAgentById(_id: string): Promise<StoredAgentRecord | null> {
    throw new Error("not used");
  }
  async findActiveAgentByTokenDigest(_d: string): Promise<StoredAgentCredential | null> {
    throw new Error("not used");
  }
  async createAgent(_in: CreateAgentRecordInput): Promise<StoredAgentRecord> {
    throw new Error("not used");
  }
  async revokeAgent(_id: string): Promise<StoredAgentRecord | null> { throw new Error("not used"); }
  async listAgents(_: boolean): Promise<readonly StoredAgentRecord[]> { throw new Error("not used"); }
  async claimTaskLease(_i: ClaimTaskLeaseInput, _e: StoredEvent): Promise<TaskLeaseRecord> {
    throw new Error("not used");
  }
  async getActiveTaskLease(_: string, __: string): Promise<TaskLeaseRecord | null> { return null; }
  async releaseTaskLease(): Promise<TaskLeaseRecord | null> { throw new Error("not used"); }
}

function makeSessionEvent(args: {
  project: string;
  source: string;
  tool: string;
  state: "active" | "stale" | "closed";
  lastUsedAt: string;
  externalSessionId?: string;
  openedAt?: string;
  timestamp?: string;
}): StoredEvent {
  return buildEnvelope(
    {
      type: "worker_session",
      project: args.project,
      source: args.source,
      content: `worker_session ${args.state} ${args.tool}`,
      context: {
        tool: args.tool,
        state: args.state,
        last_used_at: args.lastUsedAt,
        external_session_id: args.externalSessionId ?? `ext-${args.source}-${args.tool}`,
        opened_at: args.openedAt ?? args.lastUsedAt,
        resume_supported: true,
      },
    },
    args.timestamp ? { timestamp: args.timestamp } : {},
  );
}

describe("readRetentionDays", () => {
  test("throws when the env var is absent", () => {
    expect(() => readRetentionDays({})).toThrow();
    try {
      readRetentionDays({});
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      expect(String(error)).toContain(RETENTION_ENV_KEY);
    }
  });

  test("throws when the env var is whitespace", () => {
    expect(() => readRetentionDays({ [RETENTION_ENV_KEY]: "   " })).toThrow();
  });

  test("throws when the env var is non-integer", () => {
    expect(() => readRetentionDays({ [RETENTION_ENV_KEY]: "thirty" })).toThrow();
    expect(() => readRetentionDays({ [RETENTION_ENV_KEY]: "12.5" })).toThrow();
  });

  test("throws when the env var is zero or negative", () => {
    expect(() => readRetentionDays({ [RETENTION_ENV_KEY]: "0" })).toThrow();
    expect(() => readRetentionDays({ [RETENTION_ENV_KEY]: "-7" })).toThrow();
  });

  test("returns the parsed positive integer", () => {
    expect(readRetentionDays({ [RETENTION_ENV_KEY]: "30" })).toBe(30);
    expect(readRetentionDays({ [RETENTION_ENV_KEY]: "1" })).toBe(1);
    expect(readRetentionDays({ [RETENTION_ENV_KEY]: "  7  " })).toBe(7);
  });
});

describe("evictStaleSessions", () => {
  const now = new Date("2026-05-31T12:00:00.000Z");

  test("does not evict a session that's still within the retention window", async () => {
    const storage = new InMemoryStorage();
    // last_used_at 3 days ago, retention window 30 days => still live.
    storage.events.push(
      makeSessionEvent({
        project: "p",
        source: "codex-worker@gpt-6-luna",
        tool: "datacore",
        state: "active",
        lastUsedAt: "2026-05-28T12:00:00.000Z",
      }),
    );

    const result = await evictStaleSessions(storage, { retentionDays: 30 }, now);

    expect(result.evicted).toBe(0);
    expect(result.scanned).toBe(1);
    expect(result.evictedSessionEventIds).toEqual([]);
    // Only the original event in storage — no close emitted.
    expect(storage.events.length).toBe(1);
  });

  test("evicts a session whose last_used_at exceeds the retention window", async () => {
    const storage = new InMemoryStorage();
    // last_used_at 60 days ago, retention window 30 days => stale.
    const original = makeSessionEvent({
      project: "p",
      source: "codex-worker@gpt-6-luna",
      tool: "datacore",
      state: "active",
      lastUsedAt: "2026-04-01T12:00:00.000Z",
    });
    storage.events.push(original);

    const result = await evictStaleSessions(storage, { retentionDays: 30 }, now);

    expect(result.evicted).toBe(1);
    expect(result.scanned).toBe(1);
    expect(result.evictedSessionEventIds).toEqual([original.eventId]);

    // Original event untouched (append-only invariant).
    expect(storage.events).toContain(original);
    expect(original.context?.state).toBe("active");

    // A new close event was appended with the right shape.
    const closeEvents = storage.events.filter(
      (e) => e !== original && e.type === "worker_session",
    );
    expect(closeEvents.length).toBe(1);
    const close = closeEvents[0]!;
    expect(close.context?.state).toBe("closed");
    expect(close.context?.eviction_reason).toBe("stale-retention");
    expect(close.context?.evicted_session_event_id).toBe(original.eventId);
    expect(close.context?.tool).toBe("datacore");
    expect(close.project).toBe("p");
    expect(close.source).toBe("codex-worker@gpt-6-luna");
  });

  test("skips sessions already marked closed (idempotency)", async () => {
    const storage = new InMemoryStorage();
    // A closed session whose last_used_at IS stale — would otherwise be
    // evicted, but it's already closed. No new close event should be
    // appended; the function must be idempotent.
    storage.events.push(
      makeSessionEvent({
        project: "p",
        source: "codex-worker@gpt-6-luna",
        tool: "datacore",
        state: "closed",
        lastUsedAt: "2026-04-01T12:00:00.000Z",
      }),
    );

    const result = await evictStaleSessions(storage, { retentionDays: 30 }, now);

    expect(result.evicted).toBe(0);
    expect(result.evictedSessionEventIds).toEqual([]);
    expect(storage.events.length).toBe(1);
  });

  test("re-running after a successful eviction is a no-op", async () => {
    const storage = new InMemoryStorage();
    storage.events.push(
      makeSessionEvent({
        project: "p",
        source: "codex-worker@gpt-6-luna",
        tool: "datacore",
        state: "active",
        lastUsedAt: "2026-04-01T12:00:00.000Z",
        timestamp: "2026-04-01T12:00:00.000Z",
      }),
    );

    const first = await evictStaleSessions(storage, { retentionDays: 30 }, now);
    expect(first.evicted).toBe(1);

    const eventCountAfterFirst = storage.events.length;

    const second = await evictStaleSessions(storage, { retentionDays: 30 }, now);
    expect(second.evicted).toBe(0);
    // No additional events appended on second pass.
    expect(storage.events.length).toBe(eventCountAfterFirst);
  });

  test("dedups by (project, source, tool) — newest event wins", async () => {
    const storage = new InMemoryStorage();
    // Two events for the SAME (project, source, tool) — older one is
    // stale-active, newer one is closed. Eviction should look at the
    // newer (= closed) and skip.
    storage.events.push(
      makeSessionEvent({
        project: "p",
        source: "codex-worker@gpt-6-luna",
        tool: "datacore",
        state: "active",
        lastUsedAt: "2026-04-01T12:00:00.000Z",
        timestamp: "2026-04-01T12:00:00.000Z",
      }),
    );
    storage.events.push(
      makeSessionEvent({
        project: "p",
        source: "codex-worker@gpt-6-luna",
        tool: "datacore",
        state: "closed",
        lastUsedAt: "2026-04-01T12:00:00.000Z",
        timestamp: "2026-05-15T00:00:00.000Z",
      }),
    );

    const result = await evictStaleSessions(storage, { retentionDays: 30 }, now);

    expect(result.evicted).toBe(0);
    expect(result.scanned).toBe(1); // one logical session, deduped
  });

  test("evicts independently across distinct sessions", async () => {
    const storage = new InMemoryStorage();
    // Two distinct sessions — one fresh, one stale. Exactly one evicted.
    storage.events.push(
      makeSessionEvent({
        project: "p",
        source: "codex-worker@gpt-6-luna",
        tool: "datacore",
        state: "active",
        lastUsedAt: "2026-04-01T12:00:00.000Z",
      }),
    );
    storage.events.push(
      makeSessionEvent({
        project: "p",
        source: "claude-worker@sonnet",
        tool: "datacore",
        state: "active",
        lastUsedAt: "2026-05-29T12:00:00.000Z",
      }),
    );

    const result = await evictStaleSessions(storage, { retentionDays: 30 }, now);

    expect(result.evicted).toBe(1);
    expect(result.scanned).toBe(2);
  });

  test("treats schema-valid sessions consistently regardless of timing", async () => {
    // Note: the prior "defensive skip on malformed context" test was
    // removed once worker_session schema validation became mandatory at
    // buildEnvelope time. A genuinely malformed event cannot exist in
    // storage. This replacement test pins the happy-path counterpart:
    // a freshly-opened, schema-valid session is treated as live (not
    // stale) even if its `tool` differs from the dedup key set.
    const storage = new InMemoryStorage();
    storage.events.push(
      makeSessionEvent({
        project: "p",
        source: "codex-worker@gpt-6-luna",
        tool: "datacore",
        state: "active",
        lastUsedAt: "2026-05-31T11:00:00.000Z",
      }),
    );

    const result = await evictStaleSessions(storage, { retentionDays: 30 }, now);

    expect(result.evicted).toBe(0);
    expect(result.scanned).toBe(1);
  });
});
