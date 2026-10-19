import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL;
const apiKey = "warm-start-test-api-key";
const encryptionKey = "warm-start-test-encryption-key";
const defaultProject = `warm-default-${randomUUID().slice(0, 8)}`;
const otherProject = `warm-other-${randomUUID().slice(0, 8)}`;
const agent = "claude-code";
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

async function appendEvent(payload: Record<string, unknown>): Promise<Response> {
  return request("/api/v1/events", {
    body: JSON.stringify(payload),
    method: "POST",
  });
}

describe("POST /api/v1/warm-start", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for Slice 5 e2e coverage.",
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
        [defaultProject, otherProject],
      ]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = ANY($1::text[])", [
        [defaultProject, otherProject],
      ]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("assembles layered project-scoped context from stored events", async () => {
    expect(
      (await appendEvent({
        content: "Use idempotency keys before retrying timed-out payments.",
        project: defaultProject,
        source: "tech-lead",
        type: "decision",
      })).status,
    ).toBe(201);

    expect(
      (await appendEvent({
        content: "Avoid replaying a stale PSP auth token across retries.",
        project: defaultProject,
        source: "tech-lead",
        type: "lesson",
      })).status,
    ).toBe(201);

    expect(
      (await appendEvent({
        content: "Investigating retry worker behavior after gateway timeouts.",
        context: { task_id: "checkout-retry" },
        project: defaultProject,
        source: agent,
        type: "task_update",
      })).status,
    ).toBe(201);

    expect(
      (await appendEvent({
        content: "Customer reports duplicate checkout attempts after timeout.",
        project: defaultProject,
        source: "support-agent",
        type: "note",
      })).status,
    ).toBe(201);

    expect(
      (await appendEvent({
        content: "Discussed checkout retry behavior with support and payments.",
        project: defaultProject,
        source: "support-agent",
        type: "conversation",
      })).status,
    ).toBe(201);

    expect(
      (await appendEvent({
        content: "Session resumed with focus on retry-worker evidence and support handoff.",
        project: defaultProject,
        source: "claude-desktop",
        type: "session_briefing",
      })).status,
    ).toBe(201);

    expect(
      (await appendEvent({
        content: "Compressed memory briefing preserves retry-worker root cause and support evidence.",
        context: {
          compression_source: "worker",
          memory_kind: "session_briefing",
          redaction_state: "redacted",
          summary_of_event_ids: ["123e4567-e89b-12d3-a456-426614174010"],
        },
        project: defaultProject,
        source: "memory-compression-worker",
        type: "session_briefing",
      })).status,
    ).toBe(201);

    expect(
      (await appendEvent({
        content: "This other project should not leak into the default warm-start response.",
        project: otherProject,
        source: "other-agent",
        type: "decision",
      })).status,
    ).toBe(201);

    const warmStart = await request("/api/v1/warm-start", {
      body: JSON.stringify({
        agent,
        project: defaultProject,
      }),
      method: "POST",
    });

    expect(warmStart.status).toBe(200);
    const payload = (await warmStart.json()) as {
      event_count: number;
      layers_dropped: string[];
      layers_included: string[];
      preamble: string;
      project: string;
      sections: Array<{ count: number; layer: string; title: string }>;
    };

    expect(payload.project).toBe(defaultProject);
    expect(payload.event_count).toBe(7);
    expect(payload.layers_included).toContain("L0");
    expect(payload.layers_included).toContain("L1");
    expect(payload.layers_included).toContain("L2");
    expect(payload.layers_included).toContain("L3");
    expect(payload.layers_included).toContain("L4");
    expect(payload.layers_included).toContain("L5");
    expect(payload.layers_included).toContain("L6");
    expect(payload.preamble).toContain("Use idempotency keys before retrying timed-out payments.");
    expect(payload.preamble).toContain("Avoid replaying a stale PSP auth token across retries.");
    expect(payload.preamble).toContain("checkout-retry");
    expect(payload.preamble).toContain("Customer reports duplicate checkout attempts after timeout.");
    expect(payload.preamble).toContain("Discussed checkout retry behavior with support and payments.");
    expect(payload.preamble).toContain("Session resumed with focus on retry-worker evidence and support handoff.");
    expect(payload.preamble).toContain("Compressed memory briefing preserves retry-worker root cause");
    expect(payload.preamble).not.toContain("should not leak");
    expect(
      payload.sections.some((section) => section.title === "Recent decisions"),
    ).toBe(true);
    expect(
      payload.sections.some((section) => section.title === "Recent compressed memory"),
    ).toBe(true);
    expect(
      payload.sections.some(
        (section) => section.layer === "L6" && section.title === "Recent shared activity",
      ),
    ).toBe(true);

    const compressedSection = payload.sections.find(
      (section) => section.layer === "L5",
    );
    const sharedSection = payload.sections.find(
      (section) => section.layer === "L6",
    );
    expect(compressedSection?.count).toBe(1);
    expect(sharedSection?.count).toBe(3);

    const constrainedWarmStart = await request("/api/v1/warm-start", {
      body: JSON.stringify({
        agent,
        budget_tokens: 20,
        project: defaultProject,
      }),
      method: "POST",
    });

    expect(constrainedWarmStart.status).toBe(200);
    const constrainedPayload = (await constrainedWarmStart.json()) as {
      layers_dropped: string[];
      layers_included: string[];
      preamble: string;
    };

    expect(constrainedPayload.layers_dropped.slice(0, 2)).toEqual(["L6", "L5"]);
    expect(constrainedPayload.layers_included).not.toContain("L5");
    expect(constrainedPayload.layers_included).not.toContain("L6");
    expect(constrainedPayload.preamble).not.toContain(
      "Compressed memory briefing preserves retry-worker root cause",
    );
    expect(constrainedPayload.preamble).not.toContain("Customer reports duplicate checkout attempts");

    const scopedWarmStart = await request("/api/v1/warm-start", {
      body: JSON.stringify({
        agent,
        project: otherProject,
      }),
      method: "POST",
    });

    expect(scopedWarmStart.status).toBe(200);
    const scopedPayload = (await scopedWarmStart.json()) as {
      event_count: number;
      preamble: string;
      project: string;
    };

    expect(scopedPayload.project).toBe(otherProject);
    expect(scopedPayload.event_count).toBe(1);
    expect(scopedPayload.preamble).toContain("should not leak");
    expect(scopedPayload.preamble).not.toContain("idempotency keys");
  });

  test("rejects unknown request fields", async () => {
    const response = await request("/api/v1/warm-start", {
      body: JSON.stringify({
        agent,
        project: defaultProject,
        unexpected: true,
      }),
      method: "POST",
    });

    expect(response.status).toBe(422);
    const payload = (await response.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(payload.error.detail?.field).toBe("unexpected");
  });
});
