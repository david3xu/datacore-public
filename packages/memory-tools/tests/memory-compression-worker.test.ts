import { afterEach, describe, expect, test } from "bun:test";
import { main } from "../src/worker/index.ts";
import { stubRuntimeFetch, type RuntimeFetchStub } from "./helpers/runtime-fetch.ts";

const sourceEvents = [
  {
    content: "Observation one for compression.",
    context: {
      memory_kind: "observation",
      origin_client: "claude-code",
      origin_session_id: "session-1",
      phase: "implementation",
      task_id: "source-task-1",
    },
    event_id: "123e4567-e89b-12d3-a456-426614174010",
    project: "datacore",
    source: "claude-code",
    timestamp: "2026-05-02T01:00:00.000Z",
    type: "conversation",
  },
  {
    content: "Observation two for compression.",
    context: {
      memory_kind: "observation",
      origin_client: "claude-code",
      origin_session_id: "session-1",
      phase: "implementation",
      task_id: "source-task-1",
    },
    event_id: "123e4567-e89b-12d3-a456-426614174011",
    project: "datacore",
    source: "claude-code",
    timestamp: "2026-05-02T01:01:00.000Z",
    type: "note",
  },
];

const runtimes: RuntimeFetchStub[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.restore();
});

function startRuntime(events: any[] = sourceEvents): { captured: any[]; url: string } {
  const captured: any[] = [];
  const runtime = stubRuntimeFetch(({ request, body }) => {
    const url = new URL(request.url);
    if (request.method === "GET") {
      return Response.json({ count: events.length, events, project: "datacore" });
    }
    const payload = body as Record<string, any>;
    captured.push({
      authorization: request.headers.get("authorization"),
      method: request.method,
      path: url.pathname,
      payload,
    });
    if (request.method === "POST") {
      return Response.json({
        content: payload.content,
        context: payload.context,
        event_id: "123e4567-e89b-12d3-a456-426614174099",
        project: payload.project,
        source: payload.source,
        timestamp: "2026-05-02T01:02:00.000Z",
        type: payload.type,
      }, { status: 201 });
    }
    return Response.json({
      content: payload.content,
      context: payload.context,
      event_id: "task-update-1",
      project: payload.project,
      source: payload.source,
      timestamp: "2026-05-02T01:03:00.000Z",
      type: "task_update",
    });
  });
  runtimes.push(runtime);
  return { captured, url: runtime.url };
}

function workerEnv(runtimeUrl: string, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    DATACORE_MEMORY_COMPRESSION_TIMEOUT: "10",
    DATACORE_MEMORY_COMPRESSION_WORKER_SOURCE: "memory-compression-worker",
    DATACORE_MEMORY_COMPRESSION_LIMIT: "20",
    DATACORE_TASK_CONTEXT_JSON: JSON.stringify({
      memory_compression: {
        event_ids: [
          "123e4567-e89b-12d3-a456-426614174010",
          "123e4567-e89b-12d3-a456-426614174011",
        ],
         origin_session_id: "session-1",
        redaction_state: "no_sensitive_content",
        retrieval: "memory",
        source_event_ids: [
          "123e4567-e89b-12d3-a456-426614174010",
          "123e4567-e89b-12d3-a456-426614174011",
        ],
        task_id: "source-task-1",
      },
    }),
    DATACORE_TASK_ID: "memory-compress-1",
    DATACORE_TASK_PROJECT: "datacore",
    DATACORE_TASK_TYPE: "memory.compression",
    WORKER_RUNTIME_TOKEN: "worker-token",
    WORKER_RUNTIME_URL: runtimeUrl,
    ...overrides,
  };
}

describe("memory compression worker", () => {
  test("writes briefing and completes task with evidence", async () => {
    const runtime = startRuntime();

    const exitCode = await main([], workerEnv(runtime.url));

    expect(exitCode).toBe(0);
    expect(runtime.captured.map((entry) => entry.method)).toEqual(["POST", "PATCH"]);
    const briefing = runtime.captured[0];
    expect(briefing.path).toBe("/api/v1/events");
    expect(briefing.authorization).toBe("Bearer worker-token");
    expect(briefing.payload.type).toBe("session_briefing");
    expect(briefing.payload.source).toBe("memory-compression-worker");
    expect(briefing.payload.context.summary_of_event_ids).toEqual([
      "123e4567-e89b-12d3-a456-426614174010",
      "123e4567-e89b-12d3-a456-426614174011",
    ]);
    expect(briefing.payload.context.redaction_state).toBe("no_sensitive_content");

    const completion = runtime.captured[1];
    expect(completion.path).toBe("/api/v1/tasks/memory-compress-1");
    expect(completion.payload.status).toBe("completed");
    expect(completion.payload.context.evidence).toEqual([
      "memory_compression_event",
      "memory_compression_event:123e4567-e89b-12d3-a456-426614174099",
    ]);
  });

  test("blocks task when no source events match", async () => {
    const runtime = startRuntime([]);

    const exitCode = await main([], workerEnv(runtime.url));

    expect(exitCode).toBe(1);
    expect(runtime.captured.map((entry) => entry.method)).toEqual(["PATCH"]);
    expect(runtime.captured[0].payload.status).toBe("blocked");
    expect(runtime.captured[0].payload.content).toContain("No source observations matched");
    expect(runtime.captured[0].payload.context.evidence).toEqual(["memory_compression_blocked"]);
  });

  test("unsupported model mode blocks with visible evidence", async () => {
    const runtime = startRuntime();

    const exitCode = await main([], workerEnv(runtime.url, { DATACORE_MEMORY_COMPRESSION_MODE: "model" }));

    expect(exitCode).toBe(1);
    expect(runtime.captured.map((entry) => entry.method)).toEqual(["PATCH"]);
    expect(runtime.captured[0].payload.status).toBe("blocked");
    expect(runtime.captured[0].payload.content).toContain("Model-backed memory compression");
  });
});
