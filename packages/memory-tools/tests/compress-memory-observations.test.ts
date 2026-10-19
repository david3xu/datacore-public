import { afterEach, describe, expect, test } from "bun:test";
import { main } from "../src/compression/index.ts";
import { parseArgs } from "../src/compression/args.ts";
import { buildBriefingEvent, filterEvents } from "../src/compression/briefing.ts";
import { stubRuntimeFetch, type RuntimeFetchStub } from "./helpers/runtime-fetch.ts";

const sourceEvents = [
  {
    event_id: "123e4567-e89b-12d3-a456-426614174010",
    timestamp: "2026-05-02T01:00:00.000Z",
    project: "datacore",
    source: "claude-code",
    type: "conversation",
    content: "Found that Runtime warm_start already layers decisions, lessons, task activity, and shared activity.",
    context: {
      memory_kind: "observation",
      origin_client: "claude-code",
      origin_session_id: "session-1",
      task_id: "mem-1",
      phase: "implementation",
      content_hash: "sha256:source1",
      redaction_state: "redacted",
    },
  },
  {
    event_id: "123e4567-e89b-12d3-a456-426614174011",
    timestamp: "2026-05-02T01:01:00.000Z",
    project: "datacore",
    source: "claude-code",
    type: "note",
    content: "Use existing Runtime event identity for compression source linkage.",
    context: {
      memory_kind: "observation",
      origin_client: "claude-code",
      origin_session_id: "session-1",
      task_id: "mem-1",
      phase: "implementation",
      content_hash: "sha256:source2",
      redaction_state: "redacted",
    },
  },
];

const runtimes: RuntimeFetchStub[] = [];
const requiredCompressionArgs = [
  "--timeout", "1",
  "--limit", "10",
  "--output-source", "memory-compression-worker",
  "--redaction-state", "redacted",
];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.restore();
});

function startRuntime(): { captured: any[]; url: string } {
  const captured: any[] = [];
  const runtime = stubRuntimeFetch(({ request, body }) => {
    const url = new URL(request.url);
    if (request.method === "GET") {
      return Response.json({ count: sourceEvents.length, project: "datacore", events: sourceEvents });
    }
    const payload = body as Record<string, any>;
    captured.push({ authorization: request.headers.get("authorization"), path: url.pathname, payload });
    return Response.json({
      event_id: "123e4567-e89b-12d3-a456-426614174099",
      timestamp: "2026-05-02T01:02:00.000Z",
      project: payload.project ?? "datacore",
      source: payload.source,
      type: payload.type,
      content: payload.content,
      context: payload.context,
    }, { status: 201 });
  });
  runtimes.push(runtime);
  return { captured, url: runtime.url };
}

describe("compress memory observations", () => {
  test("builds linked session briefing", () => {
    const args = parseArgs([
      "--source", "claude-code",
      "--runtime-url", "http://127.0.0.1:43123",
      "--origin-session-id", "session-1",
      "--task-id", "mem-1",
      "--phase", "implementation",
      ...requiredCompressionArgs,
      "--dry-run",
    ]);

    const briefing = buildBriefingEvent(sourceEvents, args);

    expect(briefing.type).toBe("session_briefing");
    expect(briefing.source).toBe("memory-compression-worker");
    expect(String(briefing.content)).toContain("Compressed memory briefing");
    expect((briefing.context as any).memory_kind).toBe("session_briefing");
    expect((briefing.context as any).compression_source).toBe("worker");
    expect((briefing.context as any).origin_session_id).toBe("session-1");
    expect((briefing.context as any).task_id).toBe("mem-1");
    expect((briefing.context as any).phase).toBe("implementation");
    expect((briefing.context as any).summary_of_event_ids).toEqual([
      "123e4567-e89b-12d3-a456-426614174010",
      "123e4567-e89b-12d3-a456-426614174011",
    ]);
    expect((briefing.context as any).content_hash).toStartWith("sha256:");
  });

  test("reads filters and writes briefing to Runtime", async () => {
    const runtime = startRuntime();

    const exitCode = await main([
      "--runtime-url", runtime.url,
      "--token", "test-token",
      "--project", "datacore",
      "--origin-session-id", "session-1",
      "--task-id", "mem-1",
      "--phase", "implementation",
      ...requiredCompressionArgs,
    ]);

    expect(exitCode).toBe(0);
    expect(runtime.captured).toHaveLength(1);
    expect(runtime.captured[0].path).toBe("/api/v1/events");
    expect(runtime.captured[0].authorization).toBe("Bearer test-token");
    expect(runtime.captured[0].payload.type).toBe("session_briefing");
    expect(runtime.captured[0].payload.project).toBe("datacore");
    expect(runtime.captured[0].payload.context.compression_source).toBe("worker");
    expect(runtime.captured[0].payload.context.summary_of_event_ids).toHaveLength(2);
  });

  test("no matching events can be detected by filter", () => {
    const args = parseArgs([
      "--runtime-url", "http://127.0.0.1:43123",
      "--origin-session-id", "missing-session",
      ...requiredCompressionArgs,
    ]);
    expect(filterEvents(sourceEvents, args)).toEqual([]);
  });

  test("Runtime read failure is non-blocking by default and blocking in strict mode", async () => {
    const runtime = stubRuntimeFetch(() => {
      throw new Error("Runtime unavailable");
    });
    runtimes.push(runtime);
    const defaultExit = await main([
      "--runtime-url", runtime.url,
      "--timeout", "0.1",
      "--limit", "10",
      "--output-source", "memory-compression-worker",
      "--redaction-state", "redacted",
      "--origin-session-id", "session-1",
    ]);
    const strictExit = await main([
      "--runtime-url", runtime.url,
      "--timeout", "0.1",
      "--limit", "10",
      "--output-source", "memory-compression-worker",
      "--redaction-state", "redacted",
      "--origin-session-id", "session-1",
      "--strict",
    ]);

    expect(defaultExit).toBe(0);
    expect(strictExit).toBe(1);
  });

  test("strict=true is blocking when briefing construction fails", async () => {
    const exitCode = await main(["--origin-session-id", "missing-session", "--strict=true"]);

    expect(exitCode).toBe(1);
  });

});
