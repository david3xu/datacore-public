import { describe, expect, test } from "bun:test";
import {
  MCP_TOOL_CLAIM_TASK,
  MCP_TOOL_LOG_EVENT,
  MCP_TOOL_START_TASK,
  MCP_TOOL_UPDATE_TASK,
  RUNTIME_MCP_PATH,
  RUNTIME_MCP_TOOLS_ALL,
} from "@datacore/runtime-contracts/runtime-mcp";

import { assertMcpToolsAvailable } from "../../basic-local-entry";

// ---------------------------------------------------------------------------
// Mock-fetch helpers. Tests inject these via opts.fetchImpl so no real
// network call is made and the helper's branching is fully exercised in
// memory.
// ---------------------------------------------------------------------------

interface MockFetchResponse {
  readonly status: number;
  readonly body: string;
}

function makeFetch(response: MockFetchResponse | (() => Promise<never>)): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof response === "function") {
      return response();
    }
    return new Response(response.body, {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

function makeToolsListBody(toolNames: readonly string[], extras: { jsonrpc?: string; id?: number } = {}): string {
  return JSON.stringify({
    jsonrpc: extras.jsonrpc ?? "2.0",
    id: extras.id ?? 1,
    result: {
      tools: toolNames.map((name) => ({ name, description: `mock tool ${name}` })),
    },
  });
}

const TEST_RUNTIME_URL = `http://127.0.0.1:43123${RUNTIME_MCP_PATH}`;
const TEST_TOKEN = "test-token-not-real";

// A small, realistic required-tool set sourced from runtime-mcp.ts constants
// (NOT a literal array). Mirrors what the auto-workflow lifecycle actually
// touches.
const AUTO_WORKFLOW_REQUIRED_TOOLS = [
  MCP_TOOL_START_TASK,
  MCP_TOOL_UPDATE_TASK,
  MCP_TOOL_CLAIM_TASK,
  MCP_TOOL_LOG_EVENT,
] as const;

const MALFORMED_TOOLS_LIST_BODIES = [
  ["non-object root", JSON.stringify("string")],
  ["missing result", JSON.stringify({ jsonrpc: "2.0", id: 1 })],
  ["missing tools", JSON.stringify({ jsonrpc: "2.0", id: 1, result: { something_else: true } })],
  ["tools is not an array", JSON.stringify({ result: { tools: "not-an-array" } })],
  [
    "tool entry is missing its name",
    JSON.stringify({ result: { tools: [{ name: "ok" }, { description: "no name" }] } }),
  ],
] as const;

describe("assertMcpToolsAvailable — runtime MCP surface contract checks", () => {
  // EDGE CASE 1: Network unreachable — connection-refused / DNS-fail / etc.
  test("edge case 1: network/transport error returns request-failed with httpStatus=null", async () => {
    const fetchImpl = makeFetch(async () => {
      throw new TypeError("fetch failed: connect ECONNREFUSED");
    });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("request-failed");
    if (result.status === "request-failed") {
      expect(result.httpStatus).toBeNull();
      expect(result.diagnostic).toMatch(/Network\/transport error/);
      expect(result.diagnostic).toMatch(/ECONNREFUSED/);
    }
  });

  // EDGE CASE 2: Auth rejected — HTTP 401
  test("edge case 2: HTTP 401 returns request-failed with httpStatus=401 and response body in diagnostic", async () => {
    const fetchImpl = makeFetch({ status: 401, body: '{"error":"unauthorized"}' });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("request-failed");
    if (result.status === "request-failed") {
      expect(result.httpStatus).toBe(401);
      expect(result.diagnostic).toMatch(/HTTP 401/);
      expect(result.diagnostic).toMatch(/unauthorized/);
    }
  });

  test("edge case 2 (variant): HTTP 5xx returns request-failed with httpStatus set", async () => {
    const fetchImpl = makeFetch({ status: 503, body: "Service Unavailable" });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("request-failed");
    if (result.status === "request-failed") {
      expect(result.httpStatus).toBe(503);
    }
  });

  // EDGE CASE 3: HTTP 200 but body isn't valid JSON
  test("edge case 3: HTTP 200 with non-JSON body returns malformed-response", async () => {
    const fetchImpl = makeFetch({ status: 200, body: "<html>not json</html>" });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("malformed-response");
    if (result.status === "malformed-response") {
      expect(result.diagnostic).toMatch(/not valid JSON/);
      expect(result.raw).toMatch(/<html>/);
    }
  });

  for (const [description, body] of MALFORMED_TOOLS_LIST_BODIES) {
    test(`edge case 3 (variant): ${description} returns malformed-response`, async () => {
      const fetchImpl = makeFetch({ status: 200, body });
      const result = await assertMcpToolsAvailable({
        runtimeMcpUrl: TEST_RUNTIME_URL,
        token: TEST_TOKEN,
        requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
        fetchImpl,
      });
      expect(result.status).toBe("malformed-response");
      if (result.status === "malformed-response") {
        expect(result.diagnostic).toMatch(/JSON-RPC tools\/list envelope/);
      }
    });
  }

  // EDGE CASE 4: Required tool missing — the actual purpose of this helper
  test("edge case 4: missing required tool returns missing-tools with explicit list and remediation", async () => {
    // Runtime has start_task and log_event but is missing claim_task and update_task.
    const availableTools = [MCP_TOOL_START_TASK, MCP_TOOL_LOG_EVENT];
    const fetchImpl = makeFetch({ status: 200, body: makeToolsListBody(availableTools) });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("missing-tools");
    if (result.status === "missing-tools") {
      expect(result.missing).toEqual([MCP_TOOL_UPDATE_TASK, MCP_TOOL_CLAIM_TASK]);
      expect(result.availableTools).toEqual(availableTools);
      expect(result.remediation).toMatch(/missing 2 tool/);
      expect(result.remediation).toMatch(/runtime image is older/);
      expect(result.remediation).toMatch(/RUNTIME_MCP_TOOLS_ALL/);
    }
  });

  test("edge case 4 (variant): all required tools missing reports the full required set", async () => {
    const fetchImpl = makeFetch({ status: 200, body: makeToolsListBody(["totally-different-tool"]) });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("missing-tools");
    if (result.status === "missing-tools") {
      expect(result.missing.length).toBe(AUTO_WORKFLOW_REQUIRED_TOOLS.length);
      expect(new Set(result.missing)).toEqual(new Set(AUTO_WORKFLOW_REQUIRED_TOOLS));
    }
  });

  // EDGE CASE 5: All required tools present (happy path) — returns ok
  test("edge case 5: all required tools present returns ok with full available set surfaced", async () => {
    // Runtime exposes a superset of what's required (the typical case).
    const availableTools = [...RUNTIME_MCP_TOOLS_ALL];
    const fetchImpl = makeFetch({ status: 200, body: makeToolsListBody(availableTools) });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      // availableTools surfaces the full runtime contract, not just the required subset
      expect(result.availableTools.length).toBe(RUNTIME_MCP_TOOLS_ALL.length);
      for (const required of AUTO_WORKFLOW_REQUIRED_TOOLS) {
        expect(result.availableTools).toContain(required);
      }
    }
  });

  test("edge case 5 (variant): required matches available exactly returns ok", async () => {
    const fetchImpl = makeFetch({
      status: 200,
      body: makeToolsListBody([...AUTO_WORKFLOW_REQUIRED_TOOLS]),
    });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("ok");
  });

  // EDGE CASE 6: Request timeout
  test("edge case 6: timeout returns request-failed with abort message", async () => {
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      // Reject when the supplied AbortSignal fires.
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) {
          signal.addEventListener("abort", () => {
            const err = new DOMException("The operation was aborted.", "AbortError");
            reject(err);
          });
        }
        // Never resolve otherwise.
      });
    }) as typeof fetch;

    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
      timeoutMs: 25,
    });
    expect(result.status).toBe("request-failed");
    if (result.status === "request-failed") {
      expect(result.httpStatus).toBeNull();
      expect(result.diagnostic).toMatch(/aborted/i);
    }
  });

  // GUARD: URL must end with /mcp; this is the JSON-RPC mount path,
  // sourced from runtime-mcp.ts (RUNTIME_MCP_PATH constant).
  test("guard: runtimeMcpUrl missing /mcp suffix returns request-failed without making a request", async () => {
    let fetchCalled = false;
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalled = true;
      return Promise.resolve(new Response("", { status: 200 }));
    }) as typeof fetch;

    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: "http://127.0.0.1:43123/something-else",
      token: TEST_TOKEN,
      requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
      fetchImpl,
    });
    expect(result.status).toBe("request-failed");
    expect(fetchCalled).toBe(false);
    if (result.status === "request-failed") {
      expect(result.diagnostic).toMatch(/must end with \/mcp/);
    }
  });

  // GUARD: Required tool list sourced from runtime-mcp.ts constants is
  // type-checked. This test exists to anchor that the helper's contract
  // accepts the constant array directly.
  test("guard: requiredTools accepts runtime-mcp.ts constants array directly (no inline literals)", async () => {
    const fetchImpl = makeFetch({ status: 200, body: makeToolsListBody([...RUNTIME_MCP_TOOLS_ALL]) });
    const result = await assertMcpToolsAvailable({
      runtimeMcpUrl: TEST_RUNTIME_URL,
      token: TEST_TOKEN,
      requiredTools: RUNTIME_MCP_TOOLS_ALL, // Whole contract; not a literal.
      fetchImpl,
    });
    expect(result.status).toBe("ok");
  });
});
