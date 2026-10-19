import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import {
  MCP_TOOL_APPEND_GRAPH_EVENT,
  MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT,
  MCP_TOOL_GET_PROJECT_GRAPH_EVENTS,
  MCP_TOOL_REGISTER_PROJECT_GRAPH,
} from "@datacore/runtime-contracts/runtime-mcp";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL;
const apiKey = "mcp-graph-test-api-key";
const encryptionKey = "mcp-graph-test-encryption-key";
const defaultProject = `mcp-graph-default-${randomUUID().slice(0, 8)}`;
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

describe("Runtime MCP graph write surfaces", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error("DATACORE_TEST_DATABASE_URL is required for MCP graph e2e coverage.");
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

  test("registers projects and appends graph events through supported MCP tools", async () => {
    const project = `mcp-graph-${randomUUID().slice(0, 8)}`;
    createdProjects.push(project);

    const register = await mcpRequest({
      id: 1,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: {
          content: "Register the graph project envelope.",
          context: {
            label: "Graph e2e",
          },
          project,
          source: "human:claude-desktop",
        },
        name: MCP_TOOL_REGISTER_PROJECT_GRAPH,
      },
    });
    expect(register.status).toBe(200);
    const registerPayload = (await register.json()) as {
      result: {
        structuredContent: {
          event: {
            content: string;
            project: string;
            source: string;
            type: string;
          };
          front_door_action: string;
        };
      };
    };
    expect(registerPayload.result.structuredContent).toEqual({
      event: expect.objectContaining({
        content: "Register the graph project envelope.",
        project,
        source: "human:claude-desktop",
        type: "project_register",
      }),
      front_door_action: "register_project_graph",
    });

    const append = await mcpRequest({
      id: 2,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: {
          content: "Register README as a graph doc node.",
          context: {
            kind: "markdown_document",
            node_id: "doc:file:README.md",
            path: "README.md",
          },
          project,
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
        name: MCP_TOOL_APPEND_GRAPH_EVENT,
      },
    });
    expect(append.status).toBe(200);
    const appendPayload = (await append.json()) as {
      result: {
        structuredContent: {
          event: {
            content: string;
            project: string;
            source: string;
            type: string;
          };
          front_door_action: string;
        };
      };
    };
    expect(appendPayload.result.structuredContent).toEqual({
      event: expect.objectContaining({
        content: "Register README as a graph doc node.",
        project,
        source: "extractor:markdown-docs",
        type: "doc_node",
      }),
      front_door_action: "append_graph_event",
    });

    const idempotentInput = {
      content: "Register runtime graph service as a code node.",
      context: {
        kind: "typescript_file",
        node_id: "code:file:services/runtime/src/features/graphs/service.ts",
        path: "services/runtime/src/features/graphs/service.ts",
      },
      project,
      source: "extractor:typescript-imports",
      type: "code_node",
    };
    const first = await mcpRequest({
      id: 3,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: idempotentInput,
        name: MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT,
      },
    });
    const second = await mcpRequest({
      id: 4,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: idempotentInput,
        name: MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT,
      },
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstPayload = (await first.json()) as {
      result: {
        structuredContent: {
          event: { event_id: string; type: string };
          graph_identity_key: string;
          inserted: boolean;
        };
      };
    };
    const secondPayload = (await second.json()) as {
      result: {
        structuredContent: {
          event: { event_id: string; type: string };
          graph_identity_key: string;
          inserted: boolean;
        };
      };
    };
    expect(firstPayload.result.structuredContent.inserted).toBe(true);
    expect(secondPayload.result.structuredContent.inserted).toBe(false);
    expect(firstPayload.result.structuredContent.event.type).toBe("code_node");
    expect(secondPayload.result.structuredContent.event.event_id).toBe(
      firstPayload.result.structuredContent.event.event_id,
    );
    expect(secondPayload.result.structuredContent.graph_identity_key).toBe(
      firstPayload.result.structuredContent.graph_identity_key,
    );

    const list = await mcpRequest({
      id: 5,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: {
          project,
        },
        name: MCP_TOOL_GET_PROJECT_GRAPH_EVENTS,
      },
    });
    expect(list.status).toBe(200);
    const listPayload = (await list.json()) as {
      result: {
        structuredContent: {
          count: number;
          events: Array<{ type: string }>;
          project: string;
        };
      };
    };
    expect(listPayload.result.structuredContent.project).toBe(project);
    expect(listPayload.result.structuredContent.count).toBe(3);
    expect(listPayload.result.structuredContent.events.map((event) => event.type)).toEqual([
      "project_register",
      "doc_node",
      "code_node",
    ]);
  });
});
