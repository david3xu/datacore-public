/**
 * Invariant: the `events` table is append-only. UPDATE and DELETE
 * statements against it must fail at the database level, not merely by
 * convention.
 *
 * Source: `docs/archive/reviews/issues/slices-1-6-issues.md` H2;
 * `docs/architecture/event-model.md` (append-only semantics).
 *
 * Status: ENFORCED. The database blocks UPDATE and DELETE against
 * `events` unless an explicit admin-only override is set.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "invariant-append-only-key";
const encryptionKey = "invariant-append-only-encryption-key";
const defaultProject = `invariant-ao-${randomUUID().slice(0, 8)}`;
// Port 0 lets the OS pick a free port; the real one is read back from the
// started server. A random port in the ephemeral range collided in CI
// (EADDRINUSE on 47158, runtime-check on ff64e30).
let serverPort = 0;
let runtime: RunningServer | undefined;
let pool: Pool | undefined;
let seededEventId: string | undefined;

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

describe("invariant: events table is append-only (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for append-only invariant coverage.",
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

    // Seed one event to target with the mutation attempts below.
    const created = await request("/api/v1/events", {
      method: "POST",
      body: JSON.stringify({
        content: "append-only invariant seed",
        project: defaultProject,
        source: "invariants-test",
        type: "note",
      }),
    });
    const body = (await created.json()) as { event_id?: string };
    seededEventId = body.event_id;
  });

  afterAll(async () => {
    if (pool && seededEventId) {
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = $1", [defaultProject]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("UPDATE on events raises", async () => {
    expect(seededEventId).toBeDefined();
    const attempt = pool!.query(
      "UPDATE events SET content = $1 WHERE event_id = $2::uuid",
      ["tampered", seededEventId],
    );
    await expect(attempt).rejects.toThrow();
  });

  test("DELETE on events raises", async () => {
    expect(seededEventId).toBeDefined();
    const attempt = pool!.query(
      "DELETE FROM events WHERE event_id = $1::uuid",
      [seededEventId],
    );
    await expect(attempt).rejects.toThrow();
  });
});
