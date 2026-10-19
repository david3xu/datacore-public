import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "test-api-key";
const encryptionKey = "search-test-encryption-key";
const defaultProject = `project-${randomUUID().slice(0, 8)}`;
const otherProject = `other-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server

let runtime: RunningServer | undefined;
let pool: Pool | undefined;

async function request(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

describe("GET /api/v1/search (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for Slice 2 e2e coverage.",
      );
    }

    pool = new Pool({ connectionString: databaseUrl });
    runtime = await startRuntimeServer({
      databaseUrl,
      defaultProject,
      encryptionKey,
      httpApiKey: apiKey,
      httpPort: 0,
      searchBackend: "postgres",
      storageBackend: "postgres",
    });
    serverPort = runtime.port;
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = ANY($1::text[])", [
        [defaultProject, otherProject],
      ]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("returns only the explicitly selected project unless a project override is explicit", async () => {
    const defaultWrite = await request("/api/v1/events", {
      body: JSON.stringify({
        content:
          "Customer checkout workflow fails on retry after payment timeout.",
        project: defaultProject,
        source: "demo-agent",
        type: "note",
      }),
      method: "POST",
    });

    expect(defaultWrite.status).toBe(201);

    const otherWrite = await request("/api/v1/events", {
      body: JSON.stringify({
        content:
          "Customer checkout workflow fails on retry after payment timeout in a different project.",
        project: otherProject,
        source: "demo-agent",
        type: "note",
      }),
      method: "POST",
    });

    expect(otherWrite.status).toBe(201);

    const defaultSearch = await request(
      `/api/v1/search?q=payment%20timeout&project=${defaultProject}`,
    );
    expect(defaultSearch.status).toBe(200);

    const defaultBody = await defaultSearch.json();
    expect(defaultBody.project).toBe(defaultProject);
    expect(defaultBody.count).toBe(1);
    expect(defaultBody.results[0].project).toBe(defaultProject);
    expect(defaultBody.results[0].snippet).toContain("<mark>payment</mark>");

    const scopedSearch = await request(
      `/api/v1/search?q=payment%20timeout&project=${otherProject}`,
    );
    expect(scopedSearch.status).toBe(200);

    const scopedBody = await scopedSearch.json();
    expect(scopedBody.project).toBe(otherProject);
    expect(scopedBody.count).toBe(1);
    expect(scopedBody.results[0].project).toBe(otherProject);

    const crossProjectSearch = await request("/api/v1/search?q=payment%20timeout&project=*");
    expect(crossProjectSearch.status).toBe(200);

    const crossProjectBody = await crossProjectSearch.json();
    expect(crossProjectBody.project).toBe("*");
    expect(crossProjectBody.count).toBe(2);
  });

  test("supports memory-scoped retrieval without introducing a second source of truth", async () => {
    const memoryPhrase = `memory retrieval proof ${Date.now()}`;

    expect(
      (
        await request("/api/v1/events", {
          body: JSON.stringify({
            content: `${memoryPhrase} from a captured observation.`,
            context: {
              compression_source: "adapter",
              memory_kind: "observation",
              origin_session_id: "memory-search-session",
            },
            project: defaultProject,
            source: "claude-code",
            type: "conversation",
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await request("/api/v1/events", {
          body: JSON.stringify({
            content: `${memoryPhrase} from a worker-generated briefing.`,
            context: {
              compression_source: "worker",
              memory_kind: "session_briefing",
              origin_session_id: "memory-search-session",
              summary_of_event_ids: ["123e4567-e89b-12d3-a456-426614174000"],
            },
            project: defaultProject,
            source: "memory-compression-worker",
            type: "session_briefing",
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await request("/api/v1/events", {
          body: JSON.stringify({
            content: `${memoryPhrase} from unrelated task activity that should be excluded.`,
            context: {
              task_id: "memory-search-task",
            },
            project: defaultProject,
            source: "claude-code",
            type: "task_update",
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    const memorySearch = await request(
      "/api/v1/search"
        + `?q=${encodeURIComponent(memoryPhrase)}`
        + `&project=${defaultProject}`
        + "&retrieval=memory"
        + "&origin_session_id=memory-search-session",
    );
    expect(memorySearch.status).toBe(200);

    const memoryBody = (await memorySearch.json()) as {
      count: number;
      project: string;
      query: string;
      read_model: {
        future_projection: string;
        kind: string;
        projection: string;
        rebuild_required: boolean;
        source_of_truth: string;
      };
      results: Array<{ context?: Record<string, unknown>; eventId: string; type: string }>;
      retrieval: string;
    };

    expect(memoryBody.project).toBe(defaultProject);
    expect(memoryBody.query).toBe(memoryPhrase);
    expect(memoryBody.retrieval).toBe("memory");
    expect(memoryBody.read_model).toEqual({
      future_projection: "optional_vector_projection",
      kind: "postgres_fts",
      optional_projection: {
        fallback_read_model: "postgres_fts",
        identity_key: "event_id",
        kind: "semantic_vector",
        rebuild_strategy: "replay_runtime_events",
        required: false,
        source_of_truth: "events",
        status: "not_configured",
      },
      projection: "events.search_document",
      rebuild_required: false,
      source_of_truth: "events",
    });
    expect(memoryBody.count).toBe(2);
    expect(memoryBody.results).toHaveLength(2);
    expect(memoryBody.results.every((result) => result.eventId.length > 0)).toBe(true);
    expect(memoryBody.results.map((result) => result.type).sort()).toEqual([
      "conversation",
      "session_briefing",
    ]);
    expect(
      memoryBody.results.every(
        (result) =>
          result.context?.origin_session_id === "memory-search-session",
      ),
    ).toBe(true);
  });

  test("rejects malformed integer limit query parameters", async () => {
    const invalidEventLimit = await request("/api/v1/events?limit=10abc");
    expect(invalidEventLimit.status).toBe(422);

    const invalidEventLimitBody = (await invalidEventLimit.json()) as {
      error: { message: string };
    };
    expect(invalidEventLimitBody.error.message).toBe('"limit" must be an integer.');

    const invalidSearchLimit = await request(
      `/api/v1/search?q=payment&project=${defaultProject}&limit=1.5`,
    );
    expect(invalidSearchLimit.status).toBe(422);

    const invalidSearchLimitBody = (await invalidSearchLimit.json()) as {
      error: { message: string };
    };
    expect(invalidSearchLimitBody.error.message).toBe('"limit" must be an integer.');

    const invalidRetrieval = await request(
      `/api/v1/search?q=payment&project=${defaultProject}&retrieval=semantic`,
    );
    expect(invalidRetrieval.status).toBe(422);

    const invalidRetrievalBody = (await invalidRetrieval.json()) as {
      error: { message: string };
    };
    expect(invalidRetrievalBody.error.message).toBe(
      '"retrieval" must be either "events" or "memory".',
    );
  });
});
