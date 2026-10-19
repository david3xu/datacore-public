import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import {
  MCP_TOOL_APPEND_GRAPH_EVENT,
  MCP_TOOL_GET_PROJECT_GRAPH_GAPS,
  MCP_TOOL_GET_PROJECT_GRAPH_HISTORY,
  MCP_TOOL_GET_PROJECT_GRAPH_NEIGHBORHOOD,
  MCP_TOOL_GET_PROJECT_GRAPH_SNAPSHOT,
  MCP_TOOL_REGISTER_PROJECT_GRAPH,
} from "@datacore/runtime-contracts/runtime-mcp";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "mcp-graph-reads-test-api-key";
const encryptionKey = "mcp-graph-reads-test-encryption-key";
const defaultProject = `mcp-graph-reads-default-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server

let runtime: RunningServer | undefined;
let pool: Pool | undefined;
const createdProjects = [defaultProject];

async function mcpRequest(body: Record<string, unknown>): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await mcpRequest({
    id: randomUUID(),
    jsonrpc: "2.0",
    method: "tools/call",
    params: {
      arguments: args,
      name,
    },
  });
  expect(response.status).toBe(200);
  const payload = (await response.json()) as {
    result: {
      structuredContent: Record<string, unknown>;
    };
  };
  return payload.result.structuredContent;
}

describe("Runtime MCP graph read surfaces (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error("DATACORE_TEST_DATABASE_URL is required for MCP graph read e2e coverage.");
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
      await pool.query("DELETE FROM projected_facts WHERE project = ANY($1::text[])", [createdProjects]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = ANY($1::text[])", [createdProjects]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("serves snapshot, history, gaps, and neighborhood for graph-backed projects", async () => {
    const project = `mcp-graph-reads-${randomUUID().slice(0, 8)}`;
    createdProjects.push(project);

    await callTool(MCP_TOOL_REGISTER_PROJECT_GRAPH, {
      content: "Register the graph read project envelope.",
      context: { label: "Graph read e2e" },
      project,
      source: "human:claude-desktop",
    });

    await callTool(MCP_TOOL_APPEND_GRAPH_EVENT, {
      content: "Register README doc node.",
      context: {
        kind: "markdown_document",
        node_id: "doc:file:README.md",
        path: "README.md",
      },
      project,
      source: "extractor:markdown-docs",
      type: "doc_node",
    });
    await callTool(MCP_TOOL_APPEND_GRAPH_EVENT, {
      content: "Register guide doc node.",
      context: {
        kind: "markdown_document",
        node_id: "doc:file:docs/guide.md",
        path: "docs/guide.md",
      },
      project,
      source: "extractor:markdown-docs",
      type: "doc_node",
    });
    await callTool(MCP_TOOL_APPEND_GRAPH_EVENT, {
      content: "Register graph service code node.",
      context: {
        kind: "typescript_file",
        node_id: "code:file:src/graph.ts",
        path: "src/graph.ts",
      },
      project,
      source: "extractor:typescript-imports",
      type: "code_node",
    });
    await callTool(MCP_TOOL_APPEND_GRAPH_EVENT, {
      content: "Register doc link from README to guide.",
      context: {
        from_node_id: "doc:file:README.md",
        relation: "links_to",
        to_node_id: "doc:file:docs/guide.md",
      },
      project,
      source: "extractor:markdown-docs",
      type: "doc_edge",
    });
    await callTool(MCP_TOOL_APPEND_GRAPH_EVENT, {
      content: "Register doc-to-code bridge from README to graph service.",
      context: {
        from_node_id: "doc:file:README.md",
        from_node_kind: "doc",
        relation: "references_code",
        to_node_id: "code:file:src/graph.ts",
        to_node_kind: "code",
      },
      project,
      source: "extractor:markdown-docs",
      type: "bridge_edge",
    });

    const snapshot = await callTool(MCP_TOOL_GET_PROJECT_GRAPH_SNAPSHOT, { project });
    expect(snapshot).toMatchObject({
      front_door_action: "get_project_graph_snapshot",
      project,
      possibly_truncated: false,
      project_register: [expect.objectContaining({ type: "project_register" })],
      doc_nodes: [
        expect.objectContaining({ context: expect.objectContaining({ node_id: "doc:file:README.md" }) }),
        expect.objectContaining({ context: expect.objectContaining({ node_id: "doc:file:docs/guide.md" }) }),
      ],
      code_nodes: [expect.objectContaining({ context: expect.objectContaining({ node_id: "code:file:src/graph.ts" }) })],
      doc_edges: [expect.objectContaining({ type: "doc_edge" })],
      bridge_edges: [expect.objectContaining({ type: "bridge_edge" })],
    });

    const history = await callTool(MCP_TOOL_GET_PROJECT_GRAPH_HISTORY, { project, limit: 2, offset: 0 });
    expect(history).toMatchObject({
      front_door_action: "get_project_graph_history",
      has_more: true,
      history_limit: 2,
      next_offset: 2,
      possibly_truncated: true,
      project,
      replay_offset: 0,
    });
    expect((history.events as Array<{ type: string }>).map((event) => event.type)).toEqual([
      "project_register",
      "doc_node",
    ]);

    const historyPage2 = await callTool(MCP_TOOL_GET_PROJECT_GRAPH_HISTORY, { project, limit: 2, offset: 2 });
    expect(historyPage2).toMatchObject({
      front_door_action: "get_project_graph_history",
      has_more: true,
      history_limit: 2,
      next_offset: 4,
      possibly_truncated: true,
      project,
      replay_offset: 2,
    });
    expect((historyPage2.events as Array<{ type: string }>).map((event) => event.type)).toEqual([
      "doc_node",
      "code_node",
    ]);

    const historyPage3 = await callTool(MCP_TOOL_GET_PROJECT_GRAPH_HISTORY, { project, limit: 2, offset: 4 });
    expect(historyPage3).toMatchObject({
      front_door_action: "get_project_graph_history",
      has_more: false,
      history_limit: 2,
      next_offset: null,
      possibly_truncated: false,
      project,
      replay_offset: 4,
    });
    expect((historyPage3.events as Array<{ type: string }>).map((event) => event.type)).toEqual([
      "doc_edge",
      "bridge_edge",
    ]);

    const gaps = await callTool(MCP_TOOL_GET_PROJECT_GRAPH_GAPS, { project, limit: 10 });
    expect(gaps).toMatchObject({
      front_door_action: "get_project_graph_gaps",
      project,
      counts: {
        unbridged_code_nodes: 0,
        unbridged_doc_nodes: 1,
      },
    });
    expect(gaps.unbridged_doc_nodes).toEqual([
      expect.objectContaining({ context: expect.objectContaining({ node_id: "doc:file:docs/guide.md" }) }),
    ]);
    expect(gaps.unbridged_code_nodes).toEqual([]);

    const neighborhood = await callTool(MCP_TOOL_GET_PROJECT_GRAPH_NEIGHBORHOOD, {
      project,
      node_id: "doc:file:README.md",
      limit: 10,
    });
    expect(neighborhood).toMatchObject({
      front_door_action: "get_project_graph_neighborhood",
      neighborhood_limit: 10,
      node_id: "doc:file:README.md",
      project,
      center: expect.objectContaining({ context: expect.objectContaining({ node_id: "doc:file:README.md" }) }),
      counts: {
        adjacent_edges: 2,
        neighbor_nodes: 2,
      },
    });
    expect(neighborhood.neighbor_nodes).toEqual([
      expect.objectContaining({ context: expect.objectContaining({ node_id: "doc:file:docs/guide.md" }) }),
      expect.objectContaining({ context: expect.objectContaining({ node_id: "code:file:src/graph.ts" }) }),
    ]);
  });
});
