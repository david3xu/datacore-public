/**
 * Surface parity: the runtime and the published contracts must describe
 * the same surface. If the runtime answers a route that is not in
 * `contracts/http/openapi.yaml`, a customer who integrates against the
 * OpenAPI file will not know about it. If OpenAPI publishes a route the
 * runtime does not answer, the contract is a lie.
 *
 * Same rule for MCP: the tools surfaced via `tools/list` and handled by
 * `tools/call` must equal the set of files under `contracts/mcp/`.
 *
 * Reads runtime routes from `src/platform/contracts/endpoints.ts` (the
 * registry), not by regex-matching the dispatcher source. The registry
 * IS the runtime\u0027s authoritative route declaration; reflecting it
 * directly is what makes this test a real parity check rather than a
 * proxy for one.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";
import { RUNTIME_MCP_TOOLS_ALL } from "@datacore/runtime-contracts/runtime-mcp";
import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";

import {
  MCP_TOOL_BUNDLE_HEADER,
  MCP_TOOL_CONTRACTS,
} from "../../src/platform/contracts/mcp-tools.ts";
import {
  ROUTE_TABLE,
  registeredOpenApiOperations,
  registeredOpenApiPaths,
} from "../../src/platform/contracts/endpoints.ts";
import { handleMcpRequest } from "../../src/transport/mcp/index.ts";
import {
  openApiOperations,
  openApiRoutes,
} from "../_support/openapi.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..");

function read(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), "utf8");
}

function runtimeRoutes(): Set<string> {
  return registeredOpenApiPaths();
}


function httpRuntimeCaseNames(): Set<string> {
  const names = new Set<string>();
  const dir = join(REPO_ROOT, "src/transport/http");
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(".ts")) {
      continue;
    }
    const source = read(`src/transport/http/${entry}`);
    for (const m of source.matchAll(/case\s+"([A-Za-z0-9_]+)":/g)) {
      names.add(m[1]);
    }
  }
  return names;
}

function mcpRuntimeCaseNames(): Set<string> {
  const names = new Set<string>();
  const dir = join(REPO_ROOT, "src/transport/mcp");

  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(".ts")) {
      continue;
    }
    const source = read(`src/transport/mcp/${entry}`);
    for (const m of source.matchAll(/case\s+(?:"([a-z_]+)"|runtimeMcp\.([A-Z0-9_]+)):/g)) {
      if (m[1]) {
        names.add(m[1]);
        continue;
      }
      if (m[2]) {
        const resolved = runtimeMcp[m[2] as keyof typeof runtimeMcp];
        if (typeof resolved === "string") {
          names.add(resolved);
        }
      }
    }
  }
  return names;
}

function mcpContractToolNames(): Set<string> {
  const dir = join(REPO_ROOT, "contracts/mcp");
  const names = new Set<string>();
  for (const entry of readdirSync(dir)) {
    if (entry.endsWith(".json")) names.add(entry.replace(/\.json$/, ""));
  }
  return names;
}

async function listMcpTools(
  authenticatedAgentId: string,
  requestedBundle?: string,
): Promise<string[]> {
  const response = await handleMcpRequest(
    new Request("http://runtime.test/mcp", {
      body: JSON.stringify({
        id: 100,
        jsonrpc: "2.0",
        method: "tools/list",
      }),
      headers: {
        ...(requestedBundle ? { [MCP_TOOL_BUNDLE_HEADER]: requestedBundle } : {}),
        "content-type": "application/json",
      },
      method: "POST",
    }),
    {} as never,
    {
      authenticatedAgentId,
      effectiveAgentId: authenticatedAgentId,
      legacyShared: false,
      scopes: ["events:read", "events:write", "facts:read", "tasks:read", "tasks:write"],
    },
  );

  const payload = await response.json() as { result: { tools: Array<{ name: string }> } };
  return payload.result.tools.map((tool) => tool.name);
}

describe("surface parity: runtime <-> published contracts", () => {
  test("every registered HTTP route is in OpenAPI", () => {
    const runtime = runtimeRoutes();
    const openapi = openApiRoutes();
    const missing = [...runtime].filter((r) => !openapi.has(r)).sort();
    expect(missing).toEqual([]);
  });

  test("every OpenAPI route is answered by the registry", () => {
    const runtime = runtimeRoutes();
    const openapi = openApiRoutes();
    const orphan = [...openapi].filter((r) => !runtime.has(r)).sort();
    expect(orphan).toEqual([]);
  });

  test("every registered HTTP operation is in OpenAPI", () => {
    const runtime = registeredOpenApiOperations();
    const openapi = openApiOperations();
    const missing = [...runtime].filter((r) => !openapi.has(r)).sort();
    expect(missing).toEqual([]);
  });

  test("every OpenAPI operation is answered by the registry", () => {
    const runtime = registeredOpenApiOperations();
    const openapi = openApiOperations();
    const orphan = [...openapi].filter((r) => !runtime.has(r)).sort();
    expect(orphan).toEqual([]);
  });

  test("every registered HTTP handler is dispatched", () => {
    const registered = new Set(ROUTE_TABLE.map((entry) => entry.handler));
    const dispatched = httpRuntimeCaseNames();
    const undispatched = [...registered].filter((n) => !dispatched.has(n)).sort();
    expect(undispatched).toEqual([]);
  });

  test("every file in contracts/mcp/ is loaded by the runtime", () => {
    const contractNames = mcpContractToolNames();
    const loadedNames = new Set(MCP_TOOL_CONTRACTS.map((t) => t.name));
    const unloaded = [...contractNames].filter((n) => !loadedNames.has(n)).sort();
    expect(unloaded).toEqual([]);
  });

  test("package-owned MCP tool list matches the loaded runtime contracts", () => {
    const loadedNames = new Set(MCP_TOOL_CONTRACTS.map((t) => t.name));
    const missingFromPackage = [...loadedNames].filter((n) => !RUNTIME_MCP_TOOLS_ALL.includes(n)).sort();
    const extraInPackage = [...RUNTIME_MCP_TOOLS_ALL].filter((n) => !loadedNames.has(n)).sort();
    expect(missingFromPackage).toEqual([]);
    expect(extraInPackage).toEqual([]);
  });

  test("every MCP tool the runtime loads is dispatched", () => {
    const loadedNames = new Set(MCP_TOOL_CONTRACTS.map((t) => t.name));
    const dispatched = mcpRuntimeCaseNames();
    const undispatched = [...loadedNames].filter((n) => !dispatched.has(n)).sort();
    expect(undispatched).toEqual([]);
  });

  test("MCP tools/list can be filtered by role-scoped tool bundle", async () => {
    const response = await handleMcpRequest(
      new Request("http://runtime.test/mcp", {
        body: JSON.stringify({
          id: 1,
          jsonrpc: "2.0",
          method: "tools/list",
        }),
        headers: {
          [MCP_TOOL_BUNDLE_HEADER]: "implementation_worker",
          "content-type": "application/json",
        },
        method: "POST",
      }),
      {} as never,
    );

    const payload = await response.json() as { result: { tools: Array<{ name: string }> } };
    const names = payload.result.tools.map((tool) => tool.name);
    expect(names).toContain(runtimeMcp.MCP_TOOL_UPDATE_TASK);
    expect(names).toContain(runtimeMcp.MCP_TOOL_SEND_TO_REVIEW);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_START_LIFECYCLE_WORK);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_WAKE_WORKER);
  });

  test("MCP tools/list defaults to the authenticated identity bundle", async () => {
    const response = await handleMcpRequest(
      new Request("http://runtime.test/mcp", {
        body: JSON.stringify({
          id: 10,
          jsonrpc: "2.0",
          method: "tools/list",
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
      {} as never,
      {
        authenticatedAgentId: "codex-worker@gpt-6-luna",
        effectiveAgentId: "codex-worker@gpt-6-luna",
        legacyShared: false,
        scopes: ["events:read", "events:write", "facts:read", "tasks:read", "tasks:write"],
      },
    );

    const payload = await response.json() as { result: { tools: Array<{ name: string }> } };
    const names = payload.result.tools.map((tool) => tool.name);
    expect(names).toContain(runtimeMcp.MCP_TOOL_UPDATE_TASK);
    expect(names).toContain(runtimeMcp.MCP_TOOL_SEND_TO_REVIEW);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_START_LIFECYCLE_WORK);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_WAKE_WORKER);
  });

  test("MCP tools/list rejects requested bundles outside the authenticated identity grant", async () => {
    const response = await handleMcpRequest(
      new Request("http://runtime.test/mcp", {
        body: JSON.stringify({
          id: 11,
          jsonrpc: "2.0",
          method: "tools/list",
        }),
        headers: {
          [MCP_TOOL_BUNDLE_HEADER]: "front_door",
          "content-type": "application/json",
        },
        method: "POST",
      }),
      {} as never,
      {
        authenticatedAgentId: "codex-worker@gpt-6-luna",
        effectiveAgentId: "codex-worker@gpt-6-luna",
        legacyShared: false,
        scopes: ["events:read", "events:write", "facts:read", "tasks:read", "tasks:write"],
      },
    );

    const payload = await response.json() as {
      error: { data: Record<string, unknown>; message: string };
    };
    expect(payload.error.message).toBe("Authenticated agent is not granted the requested MCP tool bundle.");
    expect(payload.error.data).toMatchObject({
      authenticated_agent_id: "codex-worker@gpt-6-luna",
      granted_tool_bundles: ["implementation_worker"],
      remediation: expect.objectContaining({
        remediation_kind: "mcp_tool_bundle_grant_required",
      }),
      requested_tool_bundles: ["front_door"],
      unauthorized_tool_bundles: ["front_door"],
    });
  });

  test("front-door bundle does not expose raw lifecycle recovery writes", async () => {
    const names = await listMcpTools("claude-desktop-local");
    expect(names).toContain(runtimeMcp.MCP_TOOL_START_LIFECYCLE_WORK);
    expect(names).toContain(runtimeMcp.MCP_TOOL_SEARCH);
    expect(names).toContain(runtimeMcp.MCP_TOOL_WARM_START);
    expect(names).toContain(runtimeMcp.MCP_TOOL_WAKE_WORKER);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_CONTINUE_TASK);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_RECORD_REVIEW_VERDICT);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_UPDATE_TASK);
  });

  test("lifecycle operator identity defaults to the recovery and closure bundle", async () => {
    const names = await listMcpTools("lifecycle-operator@local");
    expect(names).toContain(runtimeMcp.MCP_TOOL_START_LIFECYCLE_WORK);
    expect(names).toContain(runtimeMcp.MCP_TOOL_CONTINUE_TASK);
    expect(names).toContain(runtimeMcp.MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER);
    expect(names).toContain(runtimeMcp.MCP_TOOL_GET_PLANNING_LEDGERS);
    expect(names).toContain(runtimeMcp.MCP_TOOL_LINK_PLANNING_LEDGER);
    expect(names).toContain(runtimeMcp.MCP_TOOL_LOG_EVENT);
    expect(names).toContain(runtimeMcp.MCP_TOOL_RECORD_REVIEW_VERDICT);
    expect(names).toContain(runtimeMcp.MCP_TOOL_REVISE_PLANNING_LEDGER);
    expect(names).toContain(runtimeMcp.MCP_TOOL_UPDATE_TASK);
    expect(names).toContain(runtimeMcp.MCP_TOOL_WAKE_WORKER);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_SEND_TO_REVIEW);
    expect(names).not.toContain(runtimeMcp.MCP_TOOL_REQUEST_REWORK);
  });

  test("unrelated identities cannot request the lifecycle operator bundle", async () => {
    const response = await handleMcpRequest(
      new Request("http://runtime.test/mcp", {
        body: JSON.stringify({
          id: 12,
          jsonrpc: "2.0",
          method: "tools/list",
        }),
        headers: {
          [MCP_TOOL_BUNDLE_HEADER]: "lifecycle_operator",
          "content-type": "application/json",
        },
        method: "POST",
      }),
      {} as never,
      {
        authenticatedAgentId: "codex-worker@gpt-6-luna",
        effectiveAgentId: "codex-worker@gpt-6-luna",
        legacyShared: false,
        scopes: ["events:read", "events:write", "facts:read", "tasks:read", "tasks:write"],
      },
    );

    const payload = await response.json() as {
      error: { data: Record<string, unknown>; message: string };
    };
    expect(payload.error.message).toBe("Authenticated agent is not granted the requested MCP tool bundle.");
    expect(payload.error.data).toMatchObject({
      authenticated_agent_id: "codex-worker@gpt-6-luna",
      granted_tool_bundles: ["implementation_worker"],
      remediation: expect.objectContaining({
        remediation_kind: "mcp_tool_bundle_grant_required",
      }),
      requested_tool_bundles: ["lifecycle_operator"],
      unauthorized_tool_bundles: ["lifecycle_operator"],
    });
  });

  test("MCP tools/call returns invalid arguments as a readable tool error, not a protocol error", async () => {
    // dcp2 (2026-09-24): get_tasks called with an undeclared response_mode was
    // answered with JSON-RPC -32602; the client showed only "the connector
    // returned an error" and the Runtime logged nothing. MCP treats bad tool
    // input as a tool error so the model can read the reason and correct it.
    const response = await handleMcpRequest(
      new Request("http://runtime.test/mcp", {
        body: JSON.stringify({
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              project: "azure-smoke",
              response_mode: "compact",
            },
            name: runtimeMcp.MCP_TOOL_GET_TASKS,
          },
        }),
        headers: {
          "content-type": "application/json",
        },
        method: "POST",
      }),
      {} as never,
      {
        authenticatedAgentId: "claude-web-frontdoor",
        effectiveAgentId: "claude-web-frontdoor",
        legacyShared: false,
        scopes: ["events:read", "events:write", "facts:read", "tasks:read", "tasks:write"],
      },
    );

    const payload = await response.json() as {
      error?: unknown;
      result?: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(payload.error).toBeUndefined();
    expect(payload.result?.isError).toBe(true);
    // The reason reaches the caller.
    expect(payload.result?.content[0]?.text).toContain("response_mode");
  });

  test("MCP tools/call rejects tools outside the requested bundle", async () => {
    const response = await handleMcpRequest(
      new Request("http://runtime.test/mcp", {
        body: JSON.stringify({
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              project: "datacore-platform",
              source: "codex-worker@gpt-6-luna",
              task_id: "task-1",
            },
            name: runtimeMcp.MCP_TOOL_WAKE_WORKER,
          },
        }),
        headers: {
          "content-type": "application/json",
        },
        method: "POST",
      }),
      {} as never,
      {
        authenticatedAgentId: "codex-worker@gpt-6-luna",
        effectiveAgentId: "codex-worker@gpt-6-luna",
        legacyShared: false,
        scopes: ["events:read", "events:write", "facts:read", "tasks:read", "tasks:write"],
      },
    );

    const payload = await response.json() as {
      result: { isError: boolean; structuredContent: { error: { detail: Record<string, unknown> } } };
    };
    expect(payload.result.isError).toBe(true);
    expect(payload.result.structuredContent.error.detail).toMatchObject({
      authenticated_agent_id: "codex-worker@gpt-6-luna",
      remediation: expect.objectContaining({
        remediation_kind: "mcp_tool_action_grant_required",
      }),
      requested_tool: runtimeMcp.MCP_TOOL_WAKE_WORKER,
      tool_bundles: ["implementation_worker"],
    });
  });

  test("update_task exposes lifecycle context fields without relying on opaque context", () => {
    const updateTask = MCP_TOOL_CONTRACTS.find((tool) => tool.name === "update_task");
    expect(updateTask).toBeDefined();
    const properties = updateTask?.inputSchema.properties as Record<string, unknown>;
    expect(Object.keys(properties)).toEqual(
      expect.arrayContaining([
        "context",
        "decision_ref",
        "depends_on",
        "evidence",
        "escalation_reason",
        "metadata",
        "parent_task_id",
        "required_evidence",
        "rework_of",
        "review_for",
        "review_verdict",
      ]),
    );
  });

  test("start_task exposes canary-gated lifecycle context fields without opaque context", () => {
    const startTask = MCP_TOOL_CONTRACTS.find((tool) => tool.name === "start_task");
    expect(startTask).toBeDefined();
    const properties = startTask?.inputSchema.properties as Record<string, unknown>;
    expect(Object.keys(properties)).toEqual(
      expect.arrayContaining([
        "context",
        "decision_ref",
        "depends_on",
        "evidence",
        "metadata",
        "parent_task_id",
        "required_evidence",
        "rework_of",
        "review_for",
      ]),
    );
  });
});
