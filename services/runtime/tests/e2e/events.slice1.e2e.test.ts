import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "slice1-test-api-key";
const encryptionKey = "slice1-test-encryption-key";
const defaultProject = `slice1-default-${randomUUID().slice(0, 8)}`;
const writeProject = `slice1-write-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server
let runtime: RunningServer | undefined;
let pool: Pool | undefined;

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

describe("Slice 1 event round-trip (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for Slice 1 e2e coverage.",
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
      await pool.query("DELETE FROM projected_facts WHERE project = ANY($1::text[])", [
        [defaultProject, writeProject],
      ]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = ANY($1::text[])", [
        [defaultProject, writeProject],
      ]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("rejects server-owned envelope fields from client payloads", async () => {
    const rejected = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "client cannot set envelope fields",
        event_id: randomUUID(),
        project: writeProject,
        source: "dc-dev-1",
        timestamp: new Date().toISOString(),
        type: "note",
      }),
    });

    expect(rejected.status).toBe(422);
    const rejectedPayload = (await rejected.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(rejectedPayload.error.detail?.field).toBe("event_id");
  });

  test("rejects null project values and task events without context.task_id", async () => {
    const nullProject = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "null project should be rejected",
        project: null,
        source: "dc-dev-1",
        type: "note",
      }),
    });
    expect(nullProject.status).toBe(422);
    const nullProjectPayload = (await nullProject.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(nullProjectPayload.error.detail?.field).toBe("project");

    const missingTaskId = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "missing task id",
        context: { status: "in_progress" },
        project: writeProject,
        source: "dc-dev-1",
        type: "task_update",
      }),
    });
    expect(missingTaskId.status).toBe(422);
    const missingTaskIdPayload = (await missingTaskId.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(missingTaskIdPayload.error.detail?.field).toBe("context.task_id");
  });

  test("rejects task events whose context.status violates the published schema", async () => {
    const invalidStatus = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "invalid task status should be rejected",
        context: {
          status: "not_a_real_status",
          task_id: "slice1-invalid-status",
        },
        project: writeProject,
        source: "dc-dev-1",
        type: "task_update",
      }),
    });

    expect(invalidStatus.status).toBe(422);
    const invalidStatusPayload = (await invalidStatus.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(invalidStatusPayload.error.detail?.field).toBe("context.status");
  });

  test("normalizes event strings before schema validation", async () => {
    const whitespaceSource = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "valid content",
        project: writeProject,
        source: "   ",
        type: "note",
      }),
    });
    expect(whitespaceSource.status).toBe(422);
    const whitespaceSourcePayload = (await whitespaceSource.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(whitespaceSourcePayload.error.detail?.field).toBe("source");

    const whitespaceTaskSummary = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "task progress",
        context: {
          summary: "   ",
          task_id: "task-whitespace-summary",
        },
        project: writeProject,
        source: "dc-dev-1",
        type: "task_update",
      }),
    });
    expect(whitespaceTaskSummary.status).toBe(422);
    const whitespaceTaskSummaryPayload = (await whitespaceTaskSummary.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(whitespaceTaskSummaryPayload.error.detail?.field).toBe("context.summary");

    const normalized = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "  normalized content  ",
        project: ` ${writeProject} `,
        source: "  dc-dev-1  ",
        type: " note ",
      }),
    });
    expect(normalized.status).toBe(201);
    const normalizedPayload = (await normalized.json()) as {
      content: string;
      project: string;
      source: string;
      type: string;
    };
    expect(normalizedPayload.content).toBe("normalized content");
    expect(normalizedPayload.project).toBe(writeProject);
    expect(normalizedPayload.source).toBe("dc-dev-1");
    expect(normalizedPayload.type).toBe("note");
  });

  test("accepts conversation and session_briefing as first-class event types", async () => {
    const conversation = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "Discussed retry semantics with the payments team.",
        project: writeProject,
        source: "dc-dev-1",
        type: "conversation",
      }),
    });
    expect(conversation.status).toBe(201);
    const conversationPayload = (await conversation.json()) as {
      event_id: string;
      type: string;
    };
    expect(conversationPayload.type).toBe("conversation");

    const briefing = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "Session resumed: checkout retry findings and pending task review.",
        project: writeProject,
        source: "dc-dev-1",
        type: "session_briefing",
      }),
    });
    expect(briefing.status).toBe(201);
    const briefingPayload = (await briefing.json()) as {
      event_id: string;
      type: string;
    };
    expect(briefingPayload.type).toBe("session_briefing");

    const listed = await request(
      `/api/v1/events?project=${encodeURIComponent(writeProject)}&limit=10&type=conversation`,
    );
    expect(listed.status).toBe(200);
    const listedPayload = (await listed.json()) as {
      events: Array<{ event_id: string; type: string }>;
    };
    expect(
      listedPayload.events.some((event) => event.event_id === conversationPayload.event_id),
    ).toBe(true);
    expect(listedPayload.events.every((event) => event.type === "conversation")).toBe(true);
  });

  test("GET /ready exposes the shipped readiness body", async () => {
    const ready = await fetch(`http://127.0.0.1:${serverPort}/ready`);
    expect(ready.status).toBe(200);
    const body = await ready.json() as Record<string, unknown>;
    // Stable fields: equality.
    expect(body.search).toBe("ok");
    expect(body.status).toBe("ok");
    expect(body.storage).toBe("ok");
    expect(body.service).toBe("datacore");
    expect(typeof body.version).toBe("string");
    expect((body.version as string).length).toBeGreaterThan(0);
    expect(body.schema_version).toBe(1);
    // Dynamic fields: type + range only.
    expect(typeof body.event_count).toBe("number");
    expect(body.event_count as number).toBeGreaterThanOrEqual(0);
    expect(typeof body.projected_fact_count).toBe("number");
    expect(body.projected_fact_count as number).toBeGreaterThanOrEqual(0);
    expect(typeof body.uptime_seconds).toBe("number");
    expect(body.uptime_seconds as number).toBeGreaterThanOrEqual(0);
    // Closed schema: no extra fields beyond the documented set.
    expect(Object.keys(body).sort()).toEqual([
      "event_count", "projected_fact_count", "schema_version",
      "search", "service", "status", "storage",
      "uptime_seconds", "version",
    ]);
  });

  test("GET /metrics emits Prometheus text exposition", async () => {
    const metrics = await fetch(`http://127.0.0.1:${serverPort}/metrics`);
    expect(metrics.status).toBe(200);
    const contentType = metrics.headers.get("content-type") ?? "";
    expect(contentType.startsWith("text/plain")).toBe(true);
    const body = await metrics.text();
    // Each metric must appear as both a gauge declaration and a value
    // line. Asserting the # TYPE line keeps Prometheus' parser happy
    // and pins the metric name.
    const expected = [
      "datacore_uptime_seconds",
      "datacore_schema_version",
      "datacore_events_total",
      "datacore_projected_facts_total",
      "datacore_storage_up",
      "datacore_search_up",
    ];
    for (const name of expected) {
      expect(body).toContain(`# TYPE ${name} gauge`);
      // The value line is just the metric name followed by a number.
      const valueRe = new RegExp(`^${name} -?\\d+(?:\\.\\d+)?$`, "m");
      expect(body).toMatch(valueRe);
    }
    // Up signals should be 1 in a healthy test environment.
    expect(body).toMatch(/^datacore_storage_up 1$/m);
    expect(body).toMatch(/^datacore_search_up 1$/m);
  });

  test("authenticated POST/GET /api/v1/events round-trips through Postgres", async () => {
    const content = `slice1 proof ${Date.now()}`;

    const unauthorized = await fetch(`http://127.0.0.1:${serverPort}/api/v1/events`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        source: "dc-dev-1",
        type: "note",
        content,
        project: writeProject,
      }),
    });

    expect(unauthorized.status).toBe(401);

    const lowercaseBearer = await fetch(`http://127.0.0.1:${serverPort}/api/v1/events`, {
      method: "POST",
      headers: {
        authorization: `bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        source: "dc-dev-1",
        type: "note",
        content: `${content} lowercase bearer`,
        project: writeProject,
      }),
    });

    expect(lowercaseBearer.status).toBe(201);

    const created = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        source: "dc-dev-1",
        type: "note",
        content,
        project: writeProject,
      }),
    });

    expect(created.status).toBe(201);
    const createdPayload = (await created.json()) as {
      event_id: string;
      timestamp: string;
      project: string;
      source: string;
      type: string;
      content: string;
    };

    expect(createdPayload.event_id.length).toBeGreaterThan(0);
    expect(createdPayload.timestamp.length).toBeGreaterThan(0);
    expect(createdPayload.project).toBe(writeProject);
    expect(createdPayload.source).toBe("dc-dev-1");
    expect(createdPayload.type).toBe("note");
    expect(createdPayload.content).toBe(content);

    const listed = await request(
      `/api/v1/events?project=${encodeURIComponent(writeProject)}&limit=10`,
    );

    expect(listed.status).toBe(200);
    const listedPayload = (await listed.json()) as {
      events: Array<{
        event_id: string;
        content: string;
      }>;
      count: number;
    };

    expect(Array.isArray(listedPayload.events)).toBe(true);
    expect(listedPayload.count).toBeGreaterThan(0);
    expect(
      listedPayload.events.some(
        (event) =>
          event.event_id === createdPayload.event_id && event.content === content,
      ),
    ).toBe(true);

    if (!pool) {
      throw new Error("Postgres pool was not initialized.");
    }

    const rowResult = await pool.query<{ event_id: string; content: string }>(
      "SELECT event_id, content FROM events WHERE event_id = $1",
      [createdPayload.event_id],
    );

    expect(rowResult.rows.length).toBe(1);
    expect(rowResult.rows[0]?.content).toBe(content);
  });
});
