import { describe, expect, test } from "bun:test";

import { RUNTIME_HTTP_IDLE_TIMEOUT_SECONDS } from "../../src/app/server.ts";
import { MCP_STREAM_KEEPALIVE_MS } from "../../src/transport/mcp/stream-response.ts";

// dcp2 (2026-09-24): Bun's default 10 s idle timeout closed every idle MCP
// stream before its first 15 s keepalive, forcing clients to reconnect.
describe("HTTP idle timeout vs MCP stream keepalive", () => {
  test("an idle MCP stream survives well past its keepalive interval", () => {
    // At least two keepalives must fit inside the idle window, so one late or
    // dropped keepalive still does not close the stream.
    expect(RUNTIME_HTTP_IDLE_TIMEOUT_SECONDS * 1000).toBeGreaterThanOrEqual(MCP_STREAM_KEEPALIVE_MS * 2);
  });

  test("stays within Bun's accepted range", () => {
    expect(RUNTIME_HTTP_IDLE_TIMEOUT_SECONDS).toBeGreaterThan(0);
    expect(RUNTIME_HTTP_IDLE_TIMEOUT_SECONDS).toBeLessThanOrEqual(255);
  });
});
