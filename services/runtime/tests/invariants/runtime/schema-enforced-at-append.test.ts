/**
 * Invariant: every event accepted by the runtime validates against the
 * published JSON schemas under `contracts/event-schemas/`. In particular,
 * `_task-context.json` constrains `context.status` to a 7-value enum —
 * events with an out-of-enum status must be rejected at append, not
 * silently swallowed at read time.
 *
 * Source: `docs/architecture/event-model.md` (line ~114, "The runtime
 * validates all incoming events against these schemas before append");
 * `docs/archive/reviews/issues/slices-1-6-issues.md` H3; ADR 0003.
 *
 * Status: ENFORCED. Runtime append validates against the published event
 * JSON schemas before persistence.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "invariant-schema-key";
const encryptionKey = "invariant-schema-encryption-key";
const defaultProject = `invariant-schema-${randomUUID().slice(0, 8)}`;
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

describe("invariant: published schemas enforced at append (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for schema-enforcement invariant coverage.",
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
      await pool.query("DELETE FROM events WHERE project = $1", [defaultProject]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("rejects task event with context.status outside the published enum", async () => {
    const response = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "status enum violation",
        source: "invariants-test",
        type: "task_update",
        context: {
          task_id: "invariant-task-1",
          status: "not_a_real_status",
        },
      }),
    });

    // Finished shape: the runtime rejects the request with the documented
    // 422 validation-error envelope and nothing is persisted.
    expect(response.status).toBe(422);

    const rowCount = await pool!.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM events WHERE project = $1",
      [defaultProject],
    );
    expect(rowCount.rows[0].count).toBe("0");
  });
});
