import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { Pool } from "pg";
import {
  createRuntimeGraphWriter,
  extractBridgeGraph,
  extractMarkdownGraph,
  extractTypeScriptGraph,
  registerProjectGraphWithRuntime,
  writeExtractedGraphToRuntime,
  writeGraphEventDraftsToRuntime,
} from "@datacore/memory-tools";
import { MCP_TOOL_GET_PROJECT_GRAPH_EVENTS } from "@datacore/runtime-contracts/runtime-mcp";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "extractor-graph-test-api-key";
const encryptionKey = "extractor-graph-test-encryption-key";
const defaultProject = `extractor-graph-default-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server

let runtime: RunningServer | undefined;
let pool: Pool | undefined;
let projectRoot: string | undefined;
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

describe("extractor -> Runtime graph writeback (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for extractor graph writeback e2e coverage.",
      );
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

    projectRoot = mkdtempSync(join(tmpdir(), "datacore-graph-e2e-"));
    mkdirSync(join(projectRoot, "src"), { recursive: true });
    mkdirSync(join(projectRoot, "docs"), { recursive: true });
    writeFileSync(join(projectRoot, "src/a.ts"), 'import { b } from "./b";\nexport const a = b;\n', "utf8");
    writeFileSync(join(projectRoot, "src/b.ts"), "export const b = 1;\n", "utf8");
    writeFileSync(
      join(projectRoot, "docs/README.md"),
      "See [guide](./guide.md) and [runtime code](../src/a.ts).\n",
      "utf8",
    );
    writeFileSync(join(projectRoot, "docs/guide.md"), "Back to [readme](./README.md).\n", "utf8");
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
    if (projectRoot) {
      rmSync(projectRoot, { force: true, recursive: true });
    }
  });

  test("supports repeated and partial extractor reruns without duplicating graph state", async () => {
    const project = `extractor-graph-${randomUUID().slice(0, 8)}`;
    createdProjects.push(project);
    const root = projectRoot ?? "";
    const runtimeUrl = `http://127.0.0.1:${serverPort}/mcp`;
    const writer = createRuntimeGraphWriter({
      runtimeUrl,
      timeoutSeconds: 5,
      token: apiKey,
    });

    const register = await registerProjectGraphWithRuntime(
      {
        runtimeUrl,
        timeoutSeconds: 5,
        token: apiKey,
      },
      {
        content: "Register extractor graph project envelope.",
        context: { label: "Extractor graph e2e" },
        project,
        source: "human:claude-desktop",
      },
    );
    expect(register.event.type).toBe("project_register");

    const code = extractTypeScriptGraph({
      project,
      projectRoot: root,
      root: join(root, "src"),
    });
    const markdown = extractMarkdownGraph({
      project,
      projectRoot: root,
      root: join(root, "docs"),
    });
    const bridge = extractBridgeGraph({
      codeRoot: join(root, "src"),
      markdownRoot: join(root, "docs"),
      project,
      projectRoot: root,
    });

    const first = await writeExtractedGraphToRuntime(writer, { bridge, code, markdown });
    const second = await writeExtractedGraphToRuntime(writer, { bridge, code, markdown });
    const partial = await writeGraphEventDraftsToRuntime(writer, [
      ...markdown.edges,
      ...markdown.nodes,
    ].reverse());

    expect(first).toMatchObject({
      attempted: 8,
      inserted: 8,
      skipped: 0,
      by_type: {
        bridge_edge: { attempted: 1, inserted: 1, skipped: 0 },
        code_edge: { attempted: 1, inserted: 1, skipped: 0 },
        code_node: { attempted: 2, inserted: 2, skipped: 0 },
        doc_edge: { attempted: 2, inserted: 2, skipped: 0 },
        doc_node: { attempted: 2, inserted: 2, skipped: 0 },
      },
    });
    expect(second).toMatchObject({
      attempted: 8,
      inserted: 0,
      skipped: 8,
    });
    expect(partial).toMatchObject({
      attempted: 4,
      inserted: 0,
      skipped: 4,
    });

    const events = await mcpRequest({
      id: 1,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: { project },
        name: MCP_TOOL_GET_PROJECT_GRAPH_EVENTS,
      },
    });
    expect(events.status).toBe(200);
    const payload = (await events.json()) as {
      result: {
        structuredContent: {
          count: number;
          events: Array<{ content: string; type: string }>;
          project: string;
        };
      };
    };

    expect(payload.result.structuredContent.project).toBe(project);
    expect(payload.result.structuredContent.count).toBe(9);
    expect(payload.result.structuredContent.events.map((event) => event.type)).toEqual([
      "project_register",
      "doc_node",
      "doc_node",
      "code_node",
      "code_node",
      "doc_edge",
      "doc_edge",
      "code_edge",
      "bridge_edge",
    ]);
  });
});
