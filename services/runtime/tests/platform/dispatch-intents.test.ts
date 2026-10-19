import { describe, expect, test } from "bun:test";

import type {
  DispatchIntentClaimRecord,
  StorageAdapter,
} from "../../src/adapters/storage/contract.ts";
import { PostgresEventStore } from "../../src/adapters/storage/postgres/index.ts";
import { DatacoreError } from "../../src/platform/errors/index.ts";
import {
  handleClaimDispatchIntent,
  handleListUnclaimedDispatchIntents,
  handleRecordDispatchIntentSpawnAttempt,
} from "../../src/features/dispatch-intents/handlers.ts";
import { DISPATCH_INTENT_EVENT_TYPE } from "../../src/platform/events/types.ts";

// Oracles anchored here so a contract change breaks one declaration.
const PROJECT = "test-project";
const OTHER_PROJECT = "other-project";
const INTENT_ID = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
const BRIDGE_AGENT_ID = "host-worker-bridge-test";
const OTHER_CLAIMANT = "host-worker-bridge-other";
const TASK_ID = "task-1";
const TARGET_AGENT = "worker@impl";
const EXECUTOR_ID = "cli-executor";
const SUMMARY = "Do the thing.";
const EVENT_ID = "11111111-2222-3333-4444-555555555555";
const TIMESTAMP = "2026-08-08T00:00:00.000Z";
const CLAIMED_AT = "2026-08-08T00:00:01.000Z";
const EXPIRES_AT = "2026-08-08T00:15:01.000Z";
const SPAWN_ATTEMPTED_AT = "2026-08-08T00:00:05.000Z";
const DEFAULT_LEASE_SECONDS = 900;
const CUSTOM_LEASE_SECONDS = 60;
const DEFAULT_LIMIT = 20;
const STATUS_OK = 200;
const STATUS_CONFLICT = 409;
const STATUS_UNPROCESSABLE = 422;
const LIST_URL = "http://runtime.invalid/api/v1/dispatch-intents";
const CLAIM_URL = "http://runtime.invalid/api/v1/dispatch-intent-claims";
const LEFT_JOIN_MARKER = "LEFT JOIN dispatch_intent_claims";
const FIFO_ORDER_MARKER = "ORDER BY e.timestamp ASC";
const ON_CONFLICT_MARKER = "ON CONFLICT (intent_id) DO NOTHING";
const COALESCE_MARKER = "COALESCE(spawn_attempted_at, now())";

function intentEventRow(): Record<string, unknown> {
  return {
    content: `Requested dispatch of ${TASK_ID}.`,
    context: {
      attempt: 1,
      executor_id: EXECUTOR_ID,
      intent_id: INTENT_ID,
      summary: SUMMARY,
      target_agent: TARGET_AGENT,
      work_id: TASK_ID,
      work_kind: "task",
    },
    event_id: EVENT_ID,
    project: PROJECT,
    source: "coordinator-test",
    timestamp: TIMESTAMP,
    type: DISPATCH_INTENT_EVENT_TYPE,
  };
}

function claimRow(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    claimant_agent_id: BRIDGE_AGENT_ID,
    claimed_at: CLAIMED_AT,
    expires_at: EXPIRES_AT,
    intent_id: INTENT_ID,
    project: PROJECT,
    spawn_attempted_at: null,
    ...overrides,
  };
}

class RecordingPool {
  readonly queries: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];

  constructor(private readonly rows: Record<string, unknown>[]) {}

  async query(
    sql: string,
    values?: readonly unknown[],
  ): Promise<{ rows: Record<string, unknown>[] }> {
    this.queries.push({ sql, values });
    return { rows: this.rows };
  }

  async connect(): Promise<never> {
    throw new Error("connect() is not used by dispatch intent reads or claims.");
  }
}

function createStore(rows: Record<string, unknown>[]): {
  pool: RecordingPool;
  store: PostgresEventStore;
} {
  const pool = new RecordingPool(rows);
  return { pool, store: new PostgresEventStore(pool as never) };
}

function stubAdapter(overrides: Partial<StorageAdapter>): StorageAdapter {
  return overrides as StorageAdapter;
}

function claimRequest(body: unknown): Request {
  return new Request(CLAIM_URL, {
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

async function statusOf(work: Promise<Response>): Promise<number> {
  try {
    return (await work).status;
  } catch (error) {
    if (error instanceof DatacoreError) {
      return error.status;
    }
    throw error;
  }
}

async function errorOf(work: Promise<Response>): Promise<DatacoreError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof DatacoreError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected the call to reject.");
}

describe("PostgresEventStore dispatch intents", () => {
  test("unclaimed listing excludes claimed intents via a left join", async () => {
    const { pool, store } = createStore([intentEventRow()]);

    const intents = await store.listUnclaimedDispatchIntents(PROJECT, DEFAULT_LIMIT);

    expect(pool.queries[0]?.sql).toContain(LEFT_JOIN_MARKER);
    expect(pool.queries[0]?.sql).toContain("c.id IS NULL");
    expect(pool.queries[0]?.values).toEqual([
      DISPATCH_INTENT_EVENT_TYPE,
      PROJECT,
      DEFAULT_LIMIT,
      ["completed", "failed"],
    ]);
    expect(intents).toHaveLength(1);
    expect(intents[0]?.eventId).toBe(EVENT_ID);
  });

  test("unclaimed listing excludes intents whose task already reached a terminal status", async () => {
    // An intent outlives the task it targets. Without this exclusion the queue
    // hands out work for dead tasks: observed 2026-08-26, five intents for a task
    // failed hours earlier sat at the head of the FIFO, so they would have been
    // the first thing a newly-enabled poller spawned a real worker for.
    //
    // Asserts the mechanism, not just the parameter: the status subquery must be
    // correlated to the intent's work_id, and the terminal set must come through
    // as a bound parameter rather than being inlined.
    const { pool, store } = createStore([intentEventRow()]);

    await store.listUnclaimedDispatchIntents(PROJECT, DEFAULT_LIMIT);

    const sql = pool.queries[0]?.sql ?? "";
    // `task_events` is a CTE local to the task-listing query, NOT a relation --
    // an earlier draft of this exclusion selected FROM task_events and failed at
    // runtime with 'relation "task_events" does not exist'. The status must be
    // derived from the events table directly, correlated on the intent's work_id.
    expect(sql).toContain("FROM events te");
    expect(sql).not.toContain("FROM task_events");
    expect(sql).toContain("= e.context->>'work_id'");
    expect(sql).toContain("<> ALL($4::text[])");
    // Derived from the shared TASK_STATUS_SQL rather than a second copy of the
    // status vocabulary, and qualified so it is unambiguous inside the subquery.
    expect(sql).toContain("te.type = 'task_fail' THEN 'failed'");
    // blocked is NOT terminal: a blocked task can be unblocked and dispatched again.
    expect(pool.queries[0]?.values?.[3]).toEqual(["completed", "failed"]);
  });

  test("unclaimed listing excludes work that already holds an unexpired claim", async () => {
    // Claims are unique on intent_id and nothing keys on work_id, so N sibling
    // intents for one work item were N independently claimable spawns. The poller
    // takes one per tick, so on consecutive ticks that is two workers on one git
    // worktree -- which ADR 0027 calls worse than dispatching nothing at all.
    //
    // The exclusion is scoped to UNEXPIRED claims on purpose. A claim whose lease
    // has run out must stop suppressing its siblings, because that is the path a
    // genuine retry takes; suppressing forever would turn one failed dispatch into
    // a permanently undispatchable task.
    const { pool, store } = createStore([intentEventRow()]);

    await store.listUnclaimedDispatchIntents(PROJECT, DEFAULT_LIMIT);

    const sql = pool.queries[0]?.sql ?? "";
    expect(sql).toContain("dispatch_intent_claims c2");
    expect(sql).toContain("e2.context->>'work_id' = e.context->>'work_id'");
    expect(sql).toContain("c2.expires_at > now()");
  });

  test("unclaimed listing fails open on a task whose status cannot be established", async () => {
    // COALESCE to '' means a work_id with no task_events is kept, not dropped.
    // Unknown is not dead, and silently discarding work whose status cannot be
    // read would be a worse failure than dispatching it.
    const { pool, store } = createStore([intentEventRow()]);

    await store.listUnclaimedDispatchIntents(PROJECT, DEFAULT_LIMIT);

    expect(pool.queries[0]?.sql).toContain("COALESCE((");
    expect(pool.queries[0]?.sql).toContain("), '')");
  });

  test("unclaimed listing is FIFO, oldest first, because this is a queue not a stack", async () => {
    const { pool, store } = createStore([intentEventRow()]);

    await store.listUnclaimedDispatchIntents(undefined, DEFAULT_LIMIT);

    expect(pool.queries[0]?.sql).toContain(FIFO_ORDER_MARKER);
  });

  test("an absent project is passed as null so the filter is skipped, not matched against empty", async () => {
    const { pool, store } = createStore([]);

    await store.listUnclaimedDispatchIntents(undefined, DEFAULT_LIMIT);

    expect(pool.queries[0]?.values?.[1]).toBeNull();
  });

  test("claim uses ON CONFLICT DO NOTHING so an existing claim is never stolen", async () => {
    const { pool, store } = createStore([claimRow()]);

    const claim = await store.claimDispatchIntent({
      claimantAgentId: BRIDGE_AGENT_ID,
      intentId: INTENT_ID,
      leaseSeconds: DEFAULT_LEASE_SECONDS,
      project: PROJECT,
    });

    expect(pool.queries[0]?.sql).toContain(ON_CONFLICT_MARKER);
    expect(pool.queries[0]?.sql).not.toContain("DO UPDATE");
    expect(claim?.claimantAgentId).toBe(BRIDGE_AGENT_ID);
    expect(claim?.spawnAttemptedAt).toBeNull();
  });

  test("a conflicting claim returns null rather than throwing, so the poller can skip", async () => {
    const { store } = createStore([]);

    expect(
      await store.claimDispatchIntent({
        claimantAgentId: BRIDGE_AGENT_ID,
        intentId: INTENT_ID,
        leaseSeconds: DEFAULT_LEASE_SECONDS,
        project: PROJECT,
      }),
    ).toBeNull();
  });

  test("reading a claim surfaces the existing claimant and spawn state", async () => {
    const { store } = createStore([
      claimRow({
        claimant_agent_id: OTHER_CLAIMANT,
        spawn_attempted_at: SPAWN_ATTEMPTED_AT,
      }),
    ]);

    const claim = await store.getDispatchIntentClaim(INTENT_ID);

    expect(claim?.claimantAgentId).toBe(OTHER_CLAIMANT);
    expect(claim?.spawnAttemptedAt).toBe(SPAWN_ATTEMPTED_AT);
  });

  test("recording a spawn attempt preserves the first timestamp rather than overwriting it", async () => {
    const { pool, store } = createStore([
      claimRow({ spawn_attempted_at: SPAWN_ATTEMPTED_AT }),
    ]);

    const claim = await store.recordDispatchIntentSpawnAttempt(INTENT_ID);

    // COALESCE is the guarantee: a later re-claim path must be able to see that a
    // spawn was already attempted and refuse, which overwriting would erase.
    expect(pool.queries[0]?.sql).toContain(COALESCE_MARKER);
    expect(claim?.spawnAttemptedAt).toBe(SPAWN_ATTEMPTED_AT);
  });

  test("recording a spawn attempt for an unknown intent returns null", async () => {
    const { store } = createStore([]);

    expect(await store.recordDispatchIntentSpawnAttempt(INTENT_ID)).toBeNull();
  });
});

describe("dispatch intent HTTP handlers", () => {
  test("listing passes a trimmed project through and defaults the limit", async () => {
    const seen: Array<{ limit: number; project: string | undefined }> = [];
    const adapter = stubAdapter({
      listUnclaimedDispatchIntents: async (project, limit) => {
        seen.push({ limit, project });
        return [];
      },
    });

    await handleListUnclaimedDispatchIntents(
      new Request(`${LIST_URL}?project=%20${OTHER_PROJECT}%20`),
      adapter,
    );
    await handleListUnclaimedDispatchIntents(
      new Request(`${LIST_URL}?project=%20%20`),
      adapter,
    );

    expect(seen).toEqual([
      { limit: DEFAULT_LIMIT, project: OTHER_PROJECT },
      { limit: DEFAULT_LIMIT, project: undefined },
    ]);
  });

  test("listing rejects an out-of-range limit instead of silently clamping it", async () => {
    const adapter = stubAdapter({
      listUnclaimedDispatchIntents: async () => {
        throw new Error("storage must not be reached");
      },
    });

    expect(
      await statusOf(
        handleListUnclaimedDispatchIntents(
          new Request(`${LIST_URL}?limit=101`),
          adapter,
        ),
      ),
    ).toBe(STATUS_UNPROCESSABLE);
  });

  test("claim uses the authenticated identity as claimant, not a body field", async () => {
    let received: string | undefined;
    const adapter = stubAdapter({
      claimDispatchIntent: async (input) => {
        received = input.claimantAgentId;
        return {
          claimantAgentId: input.claimantAgentId,
          claimedAt: CLAIMED_AT,
          expiresAt: EXPIRES_AT,
          intentId: input.intentId,
          project: input.project,
          spawnAttemptedAt: null,
        } satisfies DispatchIntentClaimRecord;
      },
    });

    const response = await handleClaimDispatchIntent(
      claimRequest({
        claimant_agent_id: OTHER_CLAIMANT,
        intent_id: INTENT_ID,
        project: PROJECT,
      }),
      adapter,
      BRIDGE_AGENT_ID,
    );

    expect(response.status).toBe(STATUS_OK);
    expect(received).toBe(BRIDGE_AGENT_ID);
    expect(received).not.toBe(OTHER_CLAIMANT);
  });

  test("claim forwards an explicit lease_seconds and defaults it otherwise", async () => {
    const seen: number[] = [];
    const adapter = stubAdapter({
      claimDispatchIntent: async (input) => {
        seen.push(input.leaseSeconds);
        return {
          claimantAgentId: input.claimantAgentId,
          claimedAt: CLAIMED_AT,
          expiresAt: EXPIRES_AT,
          intentId: input.intentId,
          project: input.project,
          spawnAttemptedAt: null,
        };
      },
    });

    await handleClaimDispatchIntent(
      claimRequest({
        intent_id: INTENT_ID,
        lease_seconds: CUSTOM_LEASE_SECONDS,
        project: PROJECT,
      }),
      adapter,
      BRIDGE_AGENT_ID,
    );
    await handleClaimDispatchIntent(
      claimRequest({ intent_id: INTENT_ID, project: PROJECT }),
      adapter,
      BRIDGE_AGENT_ID,
    );

    expect(seen).toEqual([CUSTOM_LEASE_SECONDS, DEFAULT_LEASE_SECONDS]);
  });

  test("an already-claimed intent answers 409 and names the holder", async () => {
    const adapter = stubAdapter({
      claimDispatchIntent: async () => null,
      getDispatchIntentClaim: async () => ({
        claimantAgentId: OTHER_CLAIMANT,
        claimedAt: CLAIMED_AT,
        expiresAt: EXPIRES_AT,
        intentId: INTENT_ID,
        project: PROJECT,
        spawnAttemptedAt: SPAWN_ATTEMPTED_AT,
      }),
    });

    const error = await errorOf(
      handleClaimDispatchIntent(
        claimRequest({ intent_id: INTENT_ID, project: PROJECT }),
        adapter,
        BRIDGE_AGENT_ID,
      ),
    );

    expect(error.status).toBe(STATUS_CONFLICT);
    expect(error.detail?.claimant_agent_id).toBe(OTHER_CLAIMANT);
    expect(error.detail?.spawn_attempted_at).toBe(SPAWN_ATTEMPTED_AT);
  });

  test("recording a spawn attempt requires an existing claim rather than creating one", async () => {
    let recorded = false;
    const adapter = stubAdapter({
      getDispatchIntentClaim: async () => null,
      recordDispatchIntentSpawnAttempt: async () => {
        recorded = true;
        return null;
      },
    });

    const error = await errorOf(
      handleRecordDispatchIntentSpawnAttempt(
        claimRequest({ intent_id: INTENT_ID }),
        adapter,
        BRIDGE_AGENT_ID,
      ),
    );

    // Claiming must stay an explicit act: it is the step that makes a double
    // spawn impossible, so recording an attempt must never imply it.
    expect(error.status).toBe(404);
    expect(recorded).toBe(false);
  });

  test("only the claim holder may record a spawn attempt", async () => {
    let recorded = false;
    const adapter = stubAdapter({
      getDispatchIntentClaim: async () => ({
        claimantAgentId: OTHER_CLAIMANT,
        claimedAt: CLAIMED_AT,
        expiresAt: EXPIRES_AT,
        intentId: INTENT_ID,
        project: PROJECT,
        spawnAttemptedAt: null,
      }),
      recordDispatchIntentSpawnAttempt: async () => {
        recorded = true;
        return null;
      },
    });

    const error = await errorOf(
      handleRecordDispatchIntentSpawnAttempt(
        claimRequest({ intent_id: INTENT_ID }),
        adapter,
        BRIDGE_AGENT_ID,
      ),
    );

    expect(error.status).toBe(STATUS_CONFLICT);
    expect(error.detail?.claimant_agent_id).toBe(OTHER_CLAIMANT);
    expect(recorded).toBe(false);
  });

  test("recording a spawn attempt is idempotent and reports the original timestamp", async () => {
    const adapter = stubAdapter({
      getDispatchIntentClaim: async () => ({
        claimantAgentId: BRIDGE_AGENT_ID,
        claimedAt: CLAIMED_AT,
        expiresAt: EXPIRES_AT,
        intentId: INTENT_ID,
        project: PROJECT,
        spawnAttemptedAt: SPAWN_ATTEMPTED_AT,
      }),
      recordDispatchIntentSpawnAttempt: async () => ({
        claimantAgentId: BRIDGE_AGENT_ID,
        claimedAt: CLAIMED_AT,
        expiresAt: EXPIRES_AT,
        intentId: INTENT_ID,
        project: PROJECT,
        spawnAttemptedAt: SPAWN_ATTEMPTED_AT,
      }),
    });

    const response = await handleRecordDispatchIntentSpawnAttempt(
      claimRequest({ intent_id: INTENT_ID }),
      adapter,
      BRIDGE_AGENT_ID,
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(STATUS_OK);
    expect(body.spawn_attempted_at).toBe(SPAWN_ATTEMPTED_AT);
  });

  test("claim rejects a missing intent_id, missing project, and bad lease_seconds", async () => {    const adapter = stubAdapter({
      claimDispatchIntent: async () => {
        throw new Error("storage must not be reached");
      },
    });

    expect(
      await statusOf(
        handleClaimDispatchIntent(
          claimRequest({ project: PROJECT }),
          adapter,
          BRIDGE_AGENT_ID,
        ),
      ),
    ).toBe(STATUS_UNPROCESSABLE);

    expect(
      await statusOf(
        handleClaimDispatchIntent(
          claimRequest({ intent_id: INTENT_ID }),
          adapter,
          BRIDGE_AGENT_ID,
        ),
      ),
    ).toBe(STATUS_UNPROCESSABLE);

    expect(
      await statusOf(
        handleClaimDispatchIntent(
          claimRequest({
            intent_id: INTENT_ID,
            lease_seconds: 0,
            project: PROJECT,
          }),
          adapter,
          BRIDGE_AGENT_ID,
        ),
      ),
    ).toBe(STATUS_UNPROCESSABLE);
  });
});
