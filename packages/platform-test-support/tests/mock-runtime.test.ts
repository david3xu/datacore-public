// Tests the public API and projections of the mock Runtime.
import { describe, expect, test } from "bun:test";

import {
  RUNTIME_AUTH_RESOLVE_PATH,
  RUNTIME_EVENTS_PATH,
  RUNTIME_TASK_CLAIMS_PATH,
  RUNTIME_TASK_CLAIMS_RELEASE_PATH,
  RUNTIME_TASK_TEAM_STATE_PATH,
  RUNTIME_TASKS_PATH,
  RUNTIME_WORKER_SESSIONS_PATH,
} from "@datacore/runtime-contracts/runtime-http-paths";

import * as mockRuntimeExports from "@datacore/platform-test-support/mock-runtime";
import { startMockRuntimeServer } from "../src/mock-runtime.ts";
import { readBearerToken } from "../src/mock-runtime/helpers.ts";
import { createMockRuntimeTestScope } from "./helpers/mock-runtime.js";

const startMockRuntimeForTest = createMockRuntimeTestScope([]);

describe("@datacore/platform-test-support/mock-runtime", () => {
  test("accepts only Runtime's two-field bearer header shape", () => {
    const request = (authorization: string) =>
      new Request("http://datacore.test/api/v1/events", {
        headers: { authorization },
      });

    expect(readBearerToken(request("Bearer token"))).toBe("token");
    expect(readBearerToken(request("bearer token"))).toBe("token");
    for (const authorization of [
      "Bearer  token",
      "Bearer token extra",
      "Bearer\ttoken",
    ]) {
      expect(readBearerToken(request(authorization))).toBeUndefined();
    }
  });

  test("resolves authenticated and forwarded identity through the shared auth surface", async () => {
    const runtime = await startMockRuntimeForTest();
    const agent = await runtime.createAgent({
      agentId: "mock-runtime-agent",
      scopes: ["events:read", "events:write", "forward_identity"],
    });

    const response = await fetch(new URL(RUNTIME_AUTH_RESOLVE_PATH, runtime.baseUrl), {
      headers: {
        Authorization: `Bearer ${agent.token}`,
        "X-Datacore-Forwarded-Agent": "codex-worker",
      },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      authenticated_agent_id: "mock-runtime-agent",
      effective_agent_id: "codex-worker",
      forwarded_agent_id: "codex-worker",
      legacy_shared: false,
      scopes: ["events:read", "events:write", "forward_identity"],
    });
  });

  test("exports the mock runtime surface through its declared subpath", () => {
    expect(typeof mockRuntimeExports.startMockRuntimeServer).toBe("function");
    expect(mockRuntimeExports.startMockRuntimeServer).toBe(startMockRuntimeServer);
  });

  test("records forwarded event identity and projects latest worker-session state", async () => {
    const runtime = await startMockRuntimeForTest();
    const agent = await runtime.createAgent({
      agentId: "mock-runtime-agent",
      scopes: ["events:read", "events:write", "forward_identity", "tasks:write"],
    });

    const noteWrite = await fetch(new URL(RUNTIME_EVENTS_PATH, runtime.baseUrl), {
      body: JSON.stringify({
        content: "Package-owned mock runtime event",
        project: "pkg-test-support",
        source: "mock-runtime-agent",
        type: "note",
      }),
      headers: {
        Authorization: `Bearer ${agent.token}`,
        "Content-Type": "application/json",
        "X-Datacore-Forwarded-Agent": "codex-worker",
      },
      method: "POST",
    });
    expect(noteWrite.status).toBe(201);

    await fetch(new URL(RUNTIME_EVENTS_PATH, runtime.baseUrl), {
      body: JSON.stringify({
        content: "Session opened",
        context: {
          external_session_id: "codex-thread-1",
          last_used_at: "2026-05-02T00:00:00.000Z",
          opened_at: "2026-05-02T00:00:00.000Z",
          resume_supported: true,
          state: "active",
          task_id: "PKG-1",
          tool: "codex",
        },
        project: "pkg-test-support",
        source: "mock-runtime-agent",
        type: "worker_session",
      }),
      headers: {
        Authorization: `Bearer ${agent.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    await fetch(new URL(RUNTIME_EVENTS_PATH, runtime.baseUrl), {
      body: JSON.stringify({
        content: "Session resumed",
        context: {
          external_session_id: "codex-thread-1",
          last_resumed_at: "2026-05-02T00:05:00.000Z",
          last_used_at: "2026-05-02T00:05:00.000Z",
          opened_at: "2026-05-02T00:00:00.000Z",
          resume_supported: true,
          state: "active",
          task_id: "PKG-1",
          tool: "codex",
        },
        project: "pkg-test-support",
        source: "mock-runtime-agent",
        type: "worker_session",
      }),
      headers: {
        Authorization: `Bearer ${agent.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    const eventsResponse = await fetch(
      new URL(`${RUNTIME_EVENTS_PATH}?type=note`, runtime.baseUrl),
      {
        headers: {
          Authorization: `Bearer ${agent.token}`,
        },
      },
    );
    const eventsPayload = (await eventsResponse.json()) as {
      readonly events: Array<{ readonly context?: Record<string, unknown> }>;
    };
    expect(eventsPayload.events[0]?.context).toMatchObject({
      authenticated_agent_id: "mock-runtime-agent",
      forwarded_agent_id: "codex-worker",
    });

    const sessionsResponse = await fetch(
      new URL(
        `${RUNTIME_WORKER_SESSIONS_PATH}?owner_agent=mock-runtime-agent&tool=codex`,
        runtime.baseUrl,
      ),
      {
        headers: {
          Authorization: `Bearer ${agent.token}`,
        },
      },
    );
    const sessionsPayload = (await sessionsResponse.json()) as {
      readonly count: number;
      readonly sessions: Array<{
        readonly external_session_id: string;
        readonly last_resumed_at?: string | null;
        readonly task_id?: string | null;
      }>;
    };
    expect(sessionsPayload.count).toBe(1);
    expect(sessionsPayload.sessions[0]).toMatchObject({
      external_session_id: "codex-thread-1",
      last_resumed_at: "2026-05-02T00:05:00.000Z",
      task_id: "PKG-1",
    });

    const taskWrite = await fetch(new URL(RUNTIME_TASKS_PATH, runtime.baseUrl), {
      body: JSON.stringify({
        source: "mock-runtime-agent",
        summary: "Package-owned mock runtime task",
        task_id: "PKG-1",
      }),
      headers: {
        Authorization: `Bearer ${agent.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(taskWrite.status).toBe(201);
  });

  test("claims and releases tasks while projecting lease state through team-state", async () => {
    const runtime = await startMockRuntimeForTest();
    const agent = await runtime.createAgent({
      agentId: "mock-runtime-agent",
      scopes: ["tasks:read", "tasks:write"],
    });

    const taskWrite = await fetch(new URL(RUNTIME_TASKS_PATH, runtime.baseUrl), {
      body: JSON.stringify({
        assigned_to: "mock-runtime-agent",
        project: "pkg-test-support",
        source: "mock-runtime-agent",
        summary: "Claimable package-owned task",
        task_id: "PKG-CLAIM",
      }),
      headers: {
        Authorization: `Bearer ${agent.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(taskWrite.status).toBe(201);

    const claimResponse = await fetch(new URL(RUNTIME_TASK_CLAIMS_PATH, runtime.baseUrl), {
      body: JSON.stringify({
        lease_seconds: 30,
        project: "pkg-test-support",
        task_id: "PKG-CLAIM",
      }),
      headers: {
        Authorization: `Bearer ${agent.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(claimResponse.status).toBe(201);
    const claimPayload = (await claimResponse.json()) as {
      readonly lease_id: string;
      readonly task_id: string;
    };
    expect(claimPayload.task_id).toBe("PKG-CLAIM");

    const teamStateWhileLeased = await fetch(
      new URL(`${RUNTIME_TASK_TEAM_STATE_PATH}?task_id=PKG-CLAIM`, runtime.baseUrl),
      {
        headers: {
          Authorization: `Bearer ${agent.token}`,
        },
      },
    );
    expect(teamStateWhileLeased.status).toBe(200);
    expect(await teamStateWhileLeased.json()).toMatchObject({
      lease: {
        lease_id: claimPayload.lease_id,
        task_id: "PKG-CLAIM",
      },
      task_id: "PKG-CLAIM",
      wake_readiness: {
        state: "leased",
      },
    });

    const releaseResponse = await fetch(new URL(RUNTIME_TASK_CLAIMS_RELEASE_PATH, runtime.baseUrl), {
      body: JSON.stringify({
        lease_id: claimPayload.lease_id,
        project: "pkg-test-support",
        task_id: "PKG-CLAIM",
      }),
      headers: {
        Authorization: `Bearer ${agent.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(releaseResponse.status).toBe(200);
    expect(await releaseResponse.json()).toMatchObject({
      lease_id: claimPayload.lease_id,
      task_id: "PKG-CLAIM",
    });

    const teamStateAfterRelease = await fetch(
      new URL(`${RUNTIME_TASK_TEAM_STATE_PATH}?task_id=PKG-CLAIM`, runtime.baseUrl),
      {
        headers: {
          Authorization: `Bearer ${agent.token}`,
        },
      },
    );
    expect(teamStateAfterRelease.status).toBe(200);
    expect(await teamStateAfterRelease.json()).toMatchObject({
      lease: null,
      task_id: "PKG-CLAIM",
      wake_readiness: {
        state: "ready",
      },
    });
  });

  test("lists only active tasks by default and includes completed tasks when requested", async () => {
    const runtime = await startMockRuntimeForTest();
    const agent = await runtime.createAgent({
      agentId: "mock-runtime-agent",
      scopes: ["tasks:read", "tasks:write"],
    });

    for (const task of [
      {
        status: "created",
        summary: "Active task",
        task_id: "PKG-ACTIVE",
      },
      {
        status: "completed",
        summary: "Completed task",
        task_id: "PKG-COMPLETED",
      },
    ]) {
      const response = await fetch(new URL(RUNTIME_TASKS_PATH, runtime.baseUrl), {
        body: JSON.stringify({
          project: "pkg-test-support",
          source: "mock-runtime-agent",
          ...task,
        }),
        headers: {
          Authorization: `Bearer ${agent.token}`,
          "Content-Type": "application/json",
        },
        method: "POST",
      });
      expect(response.status).toBe(201);
    }

    const activeResponse = await fetch(new URL(RUNTIME_TASKS_PATH, runtime.baseUrl), {
      headers: {
        Authorization: `Bearer ${agent.token}`,
      },
    });
    expect(activeResponse.status).toBe(200);
    const activePayload = (await activeResponse.json()) as {
      readonly tasks: Array<{ readonly task_id: string }>;
    };
    expect(activePayload.tasks.map((task) => task.task_id)).toEqual(["PKG-ACTIVE"]);

    const allResponse = await fetch(new URL(`${RUNTIME_TASKS_PATH}?status=all`, runtime.baseUrl), {
      headers: {
        Authorization: `Bearer ${agent.token}`,
      },
    });
    expect(allResponse.status).toBe(200);
    const allPayload = (await allResponse.json()) as {
      readonly tasks: Array<{ readonly task_id: string }>;
    };
    expect(allPayload.tasks.map((task) => task.task_id)).toEqual([
      "PKG-ACTIVE",
      "PKG-COMPLETED",
    ]);
  });
});
