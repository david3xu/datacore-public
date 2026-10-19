import { describe, expect, test } from "bun:test";
import { PassThrough, Writable } from "node:stream";

import { forwardMcpJsonRpcLine, runStdioHttpMcpProxy } from "./index";

describe("MCP stdio HTTP proxy", () => {
  test("reports a failed handshake without copying sensitive response bodies to stderr", async () => {
    const stdin = new PassThrough();
    let output = "";
    let errors = "";
    const stdout = new Writable({ write(chunk, _encoding, callback) { output += String(chunk); callback(); } });
    const stderr = new Writable({ write(chunk, _encoding, callback) { errors += String(chunk); callback(); } });
    const run = runStdioHttpMcpProxy({
      bearerToken: "private-token",
      runtimeMcpUrl: "https://runtime.example/mcp",
      fetchImpl: async () => new Response("sensitive-response-body", { status: 403 }),
      stdin, stdout, stderr,
    });
    stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
    expect(await run).toBe(1);
    expect(JSON.parse(output).error.data.status).toBe(403);
    expect(errors).toContain("initialize failed (HTTP 403)");
    expect(errors).not.toContain("private-token");
    expect(errors).not.toContain("sensitive-response-body");
  });

  test("forwards JSON-RPC calls with bearer auth, worker identity, and role bundle", async () => {
    const calls: { body?: string; headers: Headers; method: string; url: string }[] = [];
    const response = await forwardMcpJsonRpcLine(
      JSON.stringify({
        id: 7,
        jsonrpc: "2.0",
        method: "tools/call",
        params: { arguments: { project: "datacore-platform" }, name: "get_planning_ledgers" },
      }),
      {
        bearerToken: "token-1",
        fetchImpl: async (url, init) => {
          calls.push({
            body: String(init?.body),
            headers: new Headers(init?.headers),
            method: init?.method ?? "GET",
            url: String(url),
          });
          return new Response(JSON.stringify({ id: 7, jsonrpc: "2.0", result: { ok: true } }));
        },
        forwardedAgentId: "codex-worker@gpt-6-luna",
        runtimeMcpUrl: "http://127.0.0.1:53123/mcp",
        toolBundle: "implementation_worker",
      },
    );

    expect(response).toBe(JSON.stringify({ id: 7, jsonrpc: "2.0", result: { ok: true } }));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("http://127.0.0.1:53123/mcp");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers.get("authorization")).toBe("Bearer token-1");
    expect(calls[0].headers.get("content-type")).toBe("application/json");
    expect(calls[0].headers.get("x-datacore-forwarded-agent")).toBe("codex-worker@gpt-6-luna");
    expect(calls[0].headers.get("x-datacore-mcp-tool-bundle")).toBe("implementation_worker");
    expect(JSON.parse(calls[0].body ?? "{}")).toMatchObject({ id: 7, method: "tools/call" });
  });

  test("does not forward an identity when a direct per-agent token is used", async () => {
    let forwardedAgent: string | null = null;
    await forwardMcpJsonRpcLine(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      {
        bearerToken: "token-1",
        fetchImpl: async (_url, init) => {
          forwardedAgent = new Headers(init?.headers).get("x-datacore-forwarded-agent");
          return new Response(null, { status: 202 });
        },
        runtimeMcpUrl: "http://127.0.0.1:53123/mcp",
      },
    );

    expect(forwardedAgent).toBeNull();
  });

  test("suppresses notification-only 202 responses", async () => {
    const response = await forwardMcpJsonRpcLine(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
        params: {},
      }),
      {
        bearerToken: "token-1",
        fetchImpl: async () => new Response(null, { status: 202 }),
        runtimeMcpUrl: "http://127.0.0.1:53123/mcp",
      },
    );

    expect(response).toBeUndefined();
  });

  test("returns a JSON-RPC error instead of hanging when Runtime is unreachable", async () => {
    const response = await forwardMcpJsonRpcLine(
      JSON.stringify({
        id: "close-1",
        jsonrpc: "2.0",
        method: "tools/call",
        params: { arguments: {}, name: "close_planning_ledger" },
      }),
      {
        bearerToken: "token-1",
        fetchImpl: async () => {
          throw new Error("connection refused");
        },
        runtimeMcpUrl: "http://127.0.0.1:53123/mcp",
      },
    );

    expect(JSON.parse(response ?? "{}")).toMatchObject({
      error: {
        code: -32603,
        message: "Failed to reach Datacore Runtime MCP endpoint.",
      },
      id: "close-1",
      jsonrpc: "2.0",
    });
  });
});
