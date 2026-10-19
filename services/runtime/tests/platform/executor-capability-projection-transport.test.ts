import { describe, expect, test } from "bun:test";

import { PROJECTION_CONTRACT_V1 } from "@datacore/runtime-contracts/executor-capability-projection";
import { PostgresEventStore } from "../../src/adapters/storage/postgres/index.ts";
import type {
  PublishExecutorCapabilityProjectionInput,
  StorageAdapter,
  StoredExecutorCapabilityProjection,
} from "../../src/adapters/storage/contract.ts";
import { DatacoreError } from "../../src/platform/errors/index.ts";
import {
  handlePublishExecutorCapabilityProjection,
  handleReadExecutorCapabilityProjection,
} from "../../src/features/executor-capability/handlers.ts";

// Test oracles. Anchored here rather than inlined so a contract change breaks
// one declaration instead of scattering magic strings through assertions.
const COORDINATOR_AGENT_ID = "coordinator-operator-test";
const FORWARDED_AGENT_ID = "forwarded-worker-test";
const OTHER_COORDINATOR_AGENT_ID = "coordinator-operator-other";
const GENERATED_AT = "2026-08-08T00:00:00.000Z";
const STORED_AT = "2026-08-08T00:00:30.000Z";
const NOW_MS = Date.parse("2026-08-08T00:01:00.000Z");
const EXPECTED_AGE_SECONDS = 30;
const PROJECTION_VERSION_FIRST = 1;
const PROJECTION_VERSION_SECOND = 2;
const CAPABILITY_COUNT = 2;
const STATUS_OK = 200;
const STATUS_NOT_FOUND = 404;
const STATUS_UNPROCESSABLE = 422;
const ROUTE_URL = "http://runtime.invalid/api/v1/executor-capability-projections";
const UPSERT_SQL_MARKER = "ON CONFLICT (coordinator_agent_id) DO UPDATE";
const SELECT_BY_AGENT_MARKER = "WHERE coordinator_agent_id = $1";
const SELECT_LATEST_MARKER = "ORDER BY stored_at DESC, id DESC";

function createProjection(): Record<string, unknown> {
  return {
    capabilities: [
      { executor: "cli", phases: null, projects: null, task_types: null },
      { executor: "cli", phases: ["implementation"], projects: ["project-a"], task_types: null },
    ],
    contract: PROJECTION_CONTRACT_V1,
    generated_at: GENERATED_AT,
    source: { coordinator_version: "test" },
  };
}

function createStoredRow(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    capability_count: CAPABILITY_COUNT,
    contract: PROJECTION_CONTRACT_V1,
    coordinator_agent_id: COORDINATOR_AGENT_ID,
    generated_at: GENERATED_AT,
    projection: createProjection(),
    projection_version: PROJECTION_VERSION_FIRST,
    stored_at: STORED_AT,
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
    throw new Error("connect() is not used by projection reads or writes.");
  }
}

function createStore(rows: Record<string, unknown>[]): {
  pool: RecordingPool;
  store: PostgresEventStore;
} {
  const pool = new RecordingPool(rows);
  return { pool, store: new PostgresEventStore(pool as never) };
}

function stubAdapter(
  overrides: Partial<StorageAdapter>,
): StorageAdapter {
  return overrides as StorageAdapter;
}

function publishRequest(body: unknown): Request {
  return new Request(ROUTE_URL, {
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

describe("PostgresEventStore executor capability projection", () => {
  test("publish upserts on coordinator_agent_id rather than inserting a second row", async () => {
    const { pool, store } = createStore([createStoredRow()]);
    const input: PublishExecutorCapabilityProjectionInput = {
      capabilityCount: CAPABILITY_COUNT,
      contract: PROJECTION_CONTRACT_V1,
      coordinatorAgentId: COORDINATOR_AGENT_ID,
      generatedAt: GENERATED_AT,
      projection: createProjection(),
    };

    const stored = await store.publishExecutorCapabilityProjection(input);

    expect(pool.queries).toHaveLength(1);
    expect(pool.queries[0]?.sql).toContain(UPSERT_SQL_MARKER);
    expect(stored.coordinatorAgentId).toBe(COORDINATOR_AGENT_ID);
    expect(stored.projectionVersion).toBe(PROJECTION_VERSION_FIRST);
    expect(stored.capabilityCount).toBe(CAPABILITY_COUNT);
  });

  test("republishing surfaces the incremented projection_version from the row", async () => {
    const { store } = createStore([
      createStoredRow({ projection_version: PROJECTION_VERSION_SECOND }),
    ]);

    const stored = await store.publishExecutorCapabilityProjection({
      capabilityCount: CAPABILITY_COUNT,
      contract: PROJECTION_CONTRACT_V1,
      coordinatorAgentId: COORDINATOR_AGENT_ID,
      generatedAt: GENERATED_AT,
      projection: createProjection(),
    });

    expect(stored.projectionVersion).toBe(PROJECTION_VERSION_SECOND);
  });

  test("publish serializes the projection payload as a single JSON parameter", async () => {
    const { pool, store } = createStore([createStoredRow()]);
    const projection = createProjection();

    await store.publishExecutorCapabilityProjection({
      capabilityCount: CAPABILITY_COUNT,
      contract: PROJECTION_CONTRACT_V1,
      coordinatorAgentId: COORDINATOR_AGENT_ID,
      generatedAt: GENERATED_AT,
      projection,
    });

    const values = pool.queries[0]?.values ?? [];
    expect(values[0]).toBe(COORDINATOR_AGENT_ID);
    expect(JSON.parse(String(values[4]))).toEqual(projection);
  });

  test("read filters by coordinator_agent_id when one is supplied", async () => {
    const { pool, store } = createStore([
      createStoredRow({ coordinator_agent_id: OTHER_COORDINATOR_AGENT_ID }),
    ]);

    const stored = await store.getExecutorCapabilityProjection(
      OTHER_COORDINATOR_AGENT_ID,
    );

    expect(pool.queries[0]?.sql).toContain(SELECT_BY_AGENT_MARKER);
    expect(pool.queries[0]?.values).toEqual([OTHER_COORDINATOR_AGENT_ID]);
    expect(stored?.coordinatorAgentId).toBe(OTHER_COORDINATOR_AGENT_ID);
  });

  test("read without an agent id selects the most recently stored row", async () => {
    const { pool, store } = createStore([createStoredRow()]);

    await store.getExecutorCapabilityProjection();

    expect(pool.queries[0]?.sql).toContain(SELECT_LATEST_MARKER);
    expect(pool.queries[0]?.values).toBeUndefined();
  });

  test("read returns null rather than throwing when nothing has been published", async () => {
    const { store } = createStore([]);

    expect(await store.getExecutorCapabilityProjection()).toBeNull();
  });

  test("row mapping coerces bigint-shaped counters that Postgres returns as strings", async () => {
    const { store } = createStore([
      createStoredRow({
        capability_count: String(CAPABILITY_COUNT),
        projection_version: String(PROJECTION_VERSION_SECOND),
      }),
    ]);

    const stored = await store.getExecutorCapabilityProjection();

    expect(stored?.capabilityCount).toBe(CAPABILITY_COUNT);
    expect(stored?.projectionVersion).toBe(PROJECTION_VERSION_SECOND);
  });
});

describe("executor capability projection HTTP handlers", () => {
  test("publish keys the row on the authenticated identity, never a forwarded one", async () => {
    let received: PublishExecutorCapabilityProjectionInput | undefined;
    const adapter = stubAdapter({
      publishExecutorCapabilityProjection: async (input) => {
        received = input;
        return {
          capabilityCount: input.capabilityCount,
          contract: input.contract,
          coordinatorAgentId: input.coordinatorAgentId,
          generatedAt: input.generatedAt,
          projection: input.projection,
          projectionVersion: PROJECTION_VERSION_FIRST,
          storedAt: STORED_AT,
        } satisfies StoredExecutorCapabilityProjection;
      },
    });

    const projection = createProjection();
    const response = await handlePublishExecutorCapabilityProjection(
      publishRequest({ forwarded_agent_id: FORWARDED_AGENT_ID, projection }),
      adapter,
      COORDINATOR_AGENT_ID,
    );

    expect(response.status).toBe(STATUS_OK);
    expect(received?.coordinatorAgentId).toBe(COORDINATOR_AGENT_ID);
    expect(received?.coordinatorAgentId).not.toBe(FORWARDED_AGENT_ID);
  });

  test("publish derives capability_count from the payload rather than trusting a caller field", async () => {
    let received: PublishExecutorCapabilityProjectionInput | undefined;
    const adapter = stubAdapter({
      publishExecutorCapabilityProjection: async (input) => {
        received = input;
        return {
          capabilityCount: input.capabilityCount,
          contract: input.contract,
          coordinatorAgentId: input.coordinatorAgentId,
          generatedAt: input.generatedAt,
          projection: input.projection,
          projectionVersion: PROJECTION_VERSION_FIRST,
          storedAt: STORED_AT,
        } satisfies StoredExecutorCapabilityProjection;
      },
    });

    await handlePublishExecutorCapabilityProjection(
      publishRequest({ projection: { ...createProjection(), capability_count: 99 } }),
      adapter,
      COORDINATOR_AGENT_ID,
    );

    expect(received?.capabilityCount).toBe(CAPABILITY_COUNT);
  });

  test("publish rejects a contract mismatch before touching storage", async () => {
    let called = false;
    const adapter = stubAdapter({
      publishExecutorCapabilityProjection: async () => {
        called = true;
        throw new Error("storage must not be reached");
      },
    });

    const status = await statusOf(
      handlePublishExecutorCapabilityProjection(
        publishRequest({
          projection: { ...createProjection(), contract: "executor_capability_projection_v0" },
        }),
        adapter,
        COORDINATOR_AGENT_ID,
      ),
    );

    expect(status).toBe(STATUS_UNPROCESSABLE);
    expect(called).toBe(false);
  });

  test("publish rejects an unparseable generated_at", async () => {
    const adapter = stubAdapter({
      publishExecutorCapabilityProjection: async () => {
        throw new Error("storage must not be reached");
      },
    });

    const status = await statusOf(
      handlePublishExecutorCapabilityProjection(
        publishRequest({ projection: { ...createProjection(), generated_at: "not-a-date" } }),
        adapter,
        COORDINATOR_AGENT_ID,
      ),
    );

    expect(status).toBe(STATUS_UNPROCESSABLE);
  });

  test("publish rejects a body that is not a JSON object", async () => {
    const adapter = stubAdapter({
      publishExecutorCapabilityProjection: async () => {
        throw new Error("storage must not be reached");
      },
    });

    expect(
      await statusOf(
        handlePublishExecutorCapabilityProjection(
          publishRequest("not json at all"),
          adapter,
          COORDINATOR_AGENT_ID,
        ),
      ),
    ).toBe(STATUS_UNPROCESSABLE);

    expect(
      await statusOf(
        handlePublishExecutorCapabilityProjection(
          publishRequest({ projection: [] }),
          adapter,
          COORDINATOR_AGENT_ID,
        ),
      ),
    ).toBe(STATUS_UNPROCESSABLE);
  });

  test("read reports freshness as age_seconds derived from stored_at", async () => {
    const adapter = stubAdapter({
      getExecutorCapabilityProjection: async () => ({
        capabilityCount: CAPABILITY_COUNT,
        contract: PROJECTION_CONTRACT_V1,
        coordinatorAgentId: COORDINATOR_AGENT_ID,
        generatedAt: GENERATED_AT,
        projection: createProjection(),
        projectionVersion: PROJECTION_VERSION_FIRST,
        storedAt: new Date(NOW_MS - EXPECTED_AGE_SECONDS * 1000).toISOString(),
      }),
    });

    const response = await handleReadExecutorCapabilityProjection(
      new Request(ROUTE_URL),
      adapter,
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(STATUS_OK);
    expect(Number(body.age_seconds)).toBeGreaterThanOrEqual(EXPECTED_AGE_SECONDS);
    expect(body.coordinator_agent_id).toBe(COORDINATOR_AGENT_ID);
    expect(body.projection_version).toBe(PROJECTION_VERSION_FIRST);
  });

  test("read passes a trimmed coordinator_agent_id query through, and treats blank as absent", async () => {
    const seen: Array<string | undefined> = [];
    const adapter = stubAdapter({
      getExecutorCapabilityProjection: async (coordinatorAgentId) => {
        seen.push(coordinatorAgentId);
        return {
          capabilityCount: CAPABILITY_COUNT,
          contract: PROJECTION_CONTRACT_V1,
          coordinatorAgentId: coordinatorAgentId ?? COORDINATOR_AGENT_ID,
          generatedAt: GENERATED_AT,
          projection: createProjection(),
          projectionVersion: PROJECTION_VERSION_FIRST,
          storedAt: STORED_AT,
        };
      },
    });

    await handleReadExecutorCapabilityProjection(
      new Request(`${ROUTE_URL}?coordinator_agent_id=%20${OTHER_COORDINATOR_AGENT_ID}%20`),
      adapter,
    );
    await handleReadExecutorCapabilityProjection(
      new Request(`${ROUTE_URL}?coordinator_agent_id=%20%20`),
      adapter,
    );

    expect(seen).toEqual([OTHER_COORDINATOR_AGENT_ID, undefined]);
  });

  test("read answers 404 when nothing has been published", async () => {
    const adapter = stubAdapter({
      getExecutorCapabilityProjection: async () => null,
    });

    expect(
      await statusOf(
        handleReadExecutorCapabilityProjection(new Request(ROUTE_URL), adapter),
      ),
    ).toBe(STATUS_NOT_FOUND);
  });
});
