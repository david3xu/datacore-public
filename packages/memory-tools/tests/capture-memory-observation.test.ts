import { afterEach, describe, expect, test } from "bun:test";
import { main } from "../src/capture/index.ts";
import { parseArgs } from "../src/capture/args.ts";
import { buildEvent } from "../src/capture/event.ts";
import { stubRuntimeFetch, type RuntimeFetchStub } from "./helpers/runtime-fetch.ts";

const runtimes: RuntimeFetchStub[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.restore();
});

function startRuntime(statuses: number[] = []): { captured: any[]; url: string } {
  const captured: any[] = [];
  const runtime = stubRuntimeFetch(({ request, body }) => {
    const payload = body as Record<string, any>;
    captured.push({
      authorization: request.headers.get("authorization"),
      path: new URL(request.url).pathname,
      payload,
    });
    const status = statuses.shift() ?? 200;
    return Response.json({
      content: payload.content,
      context: payload.context,
      event_id: "123e4567-e89b-12d3-a456-426614174000",
      project: payload.project ?? "default",
      source: payload.source,
      timestamp: "2026-05-02T00:00:00.000Z",
      type: payload.type,
    }, { status });
  });
  runtimes.push(runtime);
  return { captured, url: runtime.url };
}

describe("capture memory observation", () => {
  test("builds normalized observation payload with stable hash", () => {
    const args = parseArgs([
      "--source", "claude-code",
      "--content", "Read Runtime memory surfaces and found warm_start layers.",
      "--runtime-url", "http://127.0.0.1:43123",
      "--timeout", "3",
      "--origin-client", "claude-code",
      "--origin-session-id", "session-1",
      "--task-id", "mem-1",
      "--phase", "implementation",
      "--redaction-state", "redacted",
      "--dry-run",
    ]);

    const event = buildEvent({}, args);
    const repeated = buildEvent({}, args);

    expect(event.type).toBe("conversation");
    expect(event.source).toBe("claude-code");
    expect((event.context as any).memory_kind).toBe("observation");
    expect((event.context as any).compression_source).toBe("adapter");
    expect((event.context as any).phase).toBe("implementation");
    expect((event.context as any).redaction_state).toBe("redacted");
    expect((event.context as any).content_hash).toStartWith("sha256:");
    expect((event.context as any).content_hash).toBe((repeated.context as any).content_hash);
  });

  test("rejects blocked raw and secret capture keys", () => {
    const args = parseArgs([
      "--source", "claude-code",
      "--content", "Captured observation.",
      "--runtime-url", "http://127.0.0.1:43123",
      "--timeout", "3",
      "--dry-run",
    ]);

    expect(() => buildEvent({ context: { raw_transcript: "secret raw transcript" } }, args)).toThrow("raw_transcript");
    expect(() => buildEvent({ context: { safe: { "Tool-Payload": { value: "opaque" }, token: "runtime-token" } } }, args)).toThrow("context.safe.Tool-Payload");
    expect(() => buildEvent({ context: { "OPENAI-API-KEY": "secret" } }, args)).toThrow("OPENAI-API-KEY");
  });

  test("posts to Runtime events with bearer token", async () => {
    const runtime = startRuntime();

    const exitCode = await main([
      "--runtime-url", runtime.url,
      "--token", "test-token",
      "--timeout", "3",
      "--source", "claude-code",
      "--content", "Captured observation.",
      "--origin-client", "claude-code",
      "--origin-session-id", "session-1",
    ]);

    expect(exitCode).toBe(0);
    expect(runtime.captured).toHaveLength(1);
    expect(runtime.captured[0].path).toBe("/api/v1/events");
    expect(runtime.captured[0].authorization).toBe("Bearer test-token");
    expect(runtime.captured[0].payload.type).toBe("conversation");
    expect(runtime.captured[0].payload.context.origin_session_id).toBe("session-1");
  });

  test("Runtime delivery failure is non-blocking by default and blocking in strict mode", async () => {
    const runtime = stubRuntimeFetch(() => {
      throw new Error("Runtime unavailable");
    });
    runtimes.push(runtime);
    const defaultExit = await main([
      "--runtime-url", runtime.url,
      "--timeout", "0.1",
      "--source", "claude-code",
      "--content", "Captured observation.",
    ]);
    const strictExit = await main([
      "--runtime-url", runtime.url,
      "--timeout", "0.1",
      "--source", "claude-code",
      "--content", "Captured observation.",
      "--strict",
    ]);

    expect(defaultExit).toBe(0);
    expect(strictExit).toBe(1);
  });

  test("invalid enum arguments fail as usage errors", async () => {
    await expect(main([
      "--source", "claude-code",
      "--content", "Captured observation.",
      "--runtime-url", "http://127.0.0.1:43123",
      "--timeout", "3",
      "--phase", "not-a-phase",
      "--dry-run",
    ])).resolves.toBe(2);
  });
});
