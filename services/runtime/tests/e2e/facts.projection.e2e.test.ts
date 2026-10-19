import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL;
const apiKey = "slice4-test-api-key";
const encryptionKey = "slice4-test-encryption-key";
const defaultProject = `slice4-default-${randomUUID().slice(0, 8)}`;
const otherProject = `slice4-other-${randomUUID().slice(0, 8)}`;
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

describe("Slice 4 facts projection", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for Slice 4 e2e coverage.",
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

  test("projects decision/lesson facts and rebuilds from event log", async () => {
      const decisionSummary = `slice4 decision ${Date.now()}`;
      const lessonSummary = `slice4 lesson ${Date.now()}`;

      const decisionWrite = await request("/api/v1/events", {
        method: "POST",
        body: JSON.stringify({
          content: decisionSummary,
          context: { tags: ["payments", "retry", "", 7] },
          project: defaultProject,
          source: "dc-dev-4",
          type: "decision",
        }),
      });
      expect(decisionWrite.status).toBe(201);
      const decisionPayload = (await decisionWrite.json()) as { event_id: string };

      const lessonWrite = await request("/api/v1/events", {
        method: "POST",
        body: JSON.stringify({
          content: lessonSummary,
          project: defaultProject,
          source: "dc-dev-4",
          type: "lesson",
        }),
      });
      expect(lessonWrite.status).toBe(201);
      const lessonPayload = (await lessonWrite.json()) as { event_id: string };

      const otherDecision = await request("/api/v1/events", {
        method: "POST",
        body: JSON.stringify({
          content: "other project decision",
          project: otherProject,
          source: "dc-dev-4",
          type: "decision",
        }),
      });
      expect(otherDecision.status).toBe(201);

      const noteWrite = await request("/api/v1/events", {
        method: "POST",
        body: JSON.stringify({
          content: "note should not become a fact",
          project: defaultProject,
          source: "dc-dev-4",
          type: "note",
        }),
      });
      expect(noteWrite.status).toBe(201);

      const listFacts = await request(
        `/api/v1/facts?limit=10&project=${defaultProject}`,
      );
      expect(listFacts.status).toBe(200);
      const listPayload = (await listFacts.json()) as {
        count: number;
        facts: Array<{
          fact_id: string;
          source_event_id: string;
          summary: string;
          tags: string[];
          type: string;
        }>;
        project: string;
      };

      expect(listPayload.project).toBe(defaultProject);
      expect(listPayload.count).toBe(2);
      expect(listPayload.facts.map((fact) => fact.type).sort()).toEqual([
        "decision",
        "lesson",
      ]);
      expect(
        listPayload.facts.some(
          (fact) =>
            fact.source_event_id === decisionPayload.event_id &&
            fact.summary === decisionSummary &&
            fact.tags.includes("payments") &&
            JSON.stringify(fact.tags) === JSON.stringify(["payments", "retry"]),
        ),
      ).toBe(true);
      expect(
        listPayload.facts.some(
          (fact) =>
            fact.source_event_id === lessonPayload.event_id &&
            fact.summary === lessonSummary,
        ),
      ).toBe(true);

      const taggedFacts = await request(
        `/api/v1/facts?tag=payments&project=${defaultProject}`,
      );
      expect(taggedFacts.status).toBe(200);
      const taggedPayload = (await taggedFacts.json()) as {
        count: number;
        facts: Array<{ summary: string }>;
      };
      expect(taggedPayload.count).toBe(1);
      expect(taggedPayload.facts[0]?.summary).toBe(decisionSummary);

      if (!pool) {
        throw new Error("Postgres pool was not initialized.");
      }

      await pool.query("TRUNCATE TABLE projected_facts");

      const factsAfterTruncate = await request(
        `/api/v1/facts?project=${defaultProject}`,
      );
      expect(factsAfterTruncate.status).toBe(200);
      const afterTruncatePayload = (await factsAfterTruncate.json()) as {
        count: number;
      };
      expect(afterTruncatePayload.count).toBe(0);

      const rebuild = await request("/api/v1/facts/rebuild", {
        method: "POST",
      });
      expect(rebuild.status).toBe(200);
      const rebuildPayload = (await rebuild.json()) as { rebuilt: number };
      expect(rebuildPayload.rebuilt).toBeGreaterThanOrEqual(3);

      const factsAfterRebuild = await request(
        `/api/v1/facts?project=${defaultProject}`,
      );
      expect(factsAfterRebuild.status).toBe(200);
      const afterRebuildPayload = (await factsAfterRebuild.json()) as {
        count: number;
        facts: Array<{
          source_event_id: string;
          summary: string;
          tags: string[];
          type: string;
        }>;
      };
      expect(afterRebuildPayload.count).toBe(2);
      expect(
        afterRebuildPayload.facts.map((fact) => fact.source_event_id).sort(),
      ).toEqual([decisionPayload.event_id, lessonPayload.event_id].sort());
      expect(
        afterRebuildPayload.facts.some(
          (fact) =>
            fact.type === "decision" &&
            fact.summary === decisionSummary &&
            JSON.stringify(fact.tags) === JSON.stringify(["payments", "retry"]),
        ),
      ).toBe(true);
  });
});
