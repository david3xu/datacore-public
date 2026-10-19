import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL;
const apiKey = "worker-sessions-test-api-key";
const defaultProject = `worker-sessions-${randomUUID().slice(0, 8)}`;
const encryptionKey = "worker-sessions-test-encryption-key";
// Port 0 lets the OS pick a free port; the bound port is read back from the
// running server. A random pick from a fixed range collided with another e2e
// file's server on CI (EADDRINUSE on 50378) and failed the whole DB lane.
let serverPort = 0;

let runtime: RunningServer | undefined;
let pool: Pool | undefined;

async function request(path: string, init?: RequestInit): Promise<Response> {
  return await fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

describe("GET /api/v1/worker-sessions (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for worker-session e2e coverage.",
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

  test("returns the latest Runtime-owned worker-session snapshot per owner/tool", async () => {
    const openedAt = "2026-04-30T10:00:00.000Z";

    const firstAppend = await request("/api/v1/events", {
      body: JSON.stringify({
        content: "Codex worker session active for task impl-1.",
        context: {
          external_session_id: "codex-thread-1",
          last_used_at: "2026-04-30T10:10:00.000Z",
          opened_at: openedAt,
          resume_supported: true,
          state: "active",
          task_id: "impl-1",
          tool: "codex",
        },
        project: defaultProject,
        source: "codex",
        type: "worker_session",
      }),
      method: "POST",
    });
    expect(firstAppend.status).toBe(201);

    const secondAppend = await request("/api/v1/events", {
      body: JSON.stringify({
        content: "Codex resumed worker session codex-thread-1 for task impl-2.",
        context: {
          external_session_id: "codex-thread-1",
          last_resumed_at: "2026-04-30T10:20:00.000Z",
          last_used_at: "2026-04-30T10:20:00.000Z",
          opened_at: openedAt,
          resume_supported: true,
          state: "active",
          task_id: "impl-2",
          tool: "codex",
        },
        project: defaultProject,
        source: "codex",
        type: "worker_session",
      }),
      method: "POST",
    });
    expect(secondAppend.status).toBe(201);

    const thirdAppend = await request("/api/v1/events", {
      body: JSON.stringify({
        content: "Copilot session closed for review-1.",
        context: {
          closed_at: "2026-04-30T10:30:00.000Z",
          external_session_id: "copilot-thread-1",
          last_used_at: "2026-04-30T10:30:00.000Z",
          opened_at: "2026-04-30T10:15:00.000Z",
          resume_supported: false,
          state: "closed",
          task_id: "review-1",
          tool: "copilot",
        },
        project: defaultProject,
        source: "copilot",
        type: "worker_session",
      }),
      method: "POST",
    });
    expect(thirdAppend.status).toBe(201);

    const sessions = await request(
      `/api/v1/worker-sessions?project=${encodeURIComponent(defaultProject)}&limit=10`,
    );
    expect(sessions.status).toBe(200);
    const sessionsPayload = (await sessions.json()) as {
      readonly count: number;
      readonly project: string;
      readonly sessions: Array<{
        readonly closed_at: string | null;
        readonly external_session_id: string;
        readonly last_resumed_at: string | null;
        readonly owner_agent: string;
        readonly state: string;
        readonly task_id: string | null;
        readonly tool: string;
      }>;
    };
    expect(sessionsPayload.project).toBe(defaultProject);
    expect(sessionsPayload.count).toBe(2);
    expect(sessionsPayload.sessions[0]?.owner_agent).toBe("copilot");
    expect(sessionsPayload.sessions[0]?.tool).toBe("copilot");
    expect(sessionsPayload.sessions[0]?.state).toBe("closed");
    expect(sessionsPayload.sessions[1]?.owner_agent).toBe("codex");
    expect(sessionsPayload.sessions[1]?.tool).toBe("codex");
    expect(sessionsPayload.sessions[1]?.external_session_id).toBe("codex-thread-1");
    expect(sessionsPayload.sessions[1]?.task_id).toBe("impl-2");
    expect(sessionsPayload.sessions[1]?.last_resumed_at).toBe("2026-04-30T10:20:00.000Z");

    const filtered = await request(
      `/api/v1/worker-sessions?project=${encodeURIComponent(defaultProject)}&owner_agent=codex&tool=codex&state=active&limit=1`,
    );
    expect(filtered.status).toBe(200);
    const filteredPayload = (await filtered.json()) as {
      readonly count: number;
      readonly sessions: Array<{
        readonly owner_agent: string;
        readonly state: string;
        readonly tool: string;
      }>;
    };
    expect(filteredPayload.count).toBe(1);
    expect(filteredPayload.sessions[0]?.owner_agent).toBe("codex");
    expect(filteredPayload.sessions[0]?.tool).toBe("codex");
    expect(filteredPayload.sessions[0]?.state).toBe("active");
  });
});
