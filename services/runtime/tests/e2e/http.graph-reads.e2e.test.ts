import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import {
  RUNTIME_GRAPH_EVENTS_PATH,
  RUNTIME_GRAPH_GAPS_PATH,
  RUNTIME_GRAPH_HISTORY_PATH,
  RUNTIME_GRAPH_NEIGHBORHOOD_PATH,
  RUNTIME_GRAPH_PROJECTS_REGISTER_PATH,
  RUNTIME_GRAPH_SNAPSHOT_PATH,
} from "@datacore/runtime-contracts";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "http-graph-reads-test-api-key";
const encryptionKey = "http-graph-reads-test-encryption-key";
const defaultProject = `http-graph-reads-default-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server

let runtime: RunningServer | undefined;
let pool: Pool | undefined;
const createdProjects = [defaultProject];

async function httpRequest(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
}

describe("Runtime HTTP graph read surfaces (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error("DATACORE_TEST_DATABASE_URL is required for HTTP graph read e2e coverage.");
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

  test("serves snapshot, history, gaps, and neighborhood over HTTP", async () => {
    const project = `http-graph-reads-${randomUUID().slice(0, 8)}`;
    createdProjects.push(project);

    const seedWrites = [
      {
        path: RUNTIME_GRAPH_PROJECTS_REGISTER_PATH,
        payload: {
          content: "Register the graph read project envelope.",
          context: { label: "HTTP graph read e2e" },
          project,
          source: "human:claude-desktop",
        },
      },
      {
        path: RUNTIME_GRAPH_EVENTS_PATH,
        payload: {
          content: "Register README doc node.",
          context: { kind: "markdown_document", node_id: "doc:file:README.md", path: "README.md" },
          project,
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
      },
      {
        path: RUNTIME_GRAPH_EVENTS_PATH,
        payload: {
          content: "Register guide doc node.",
          context: { kind: "markdown_document", node_id: "doc:file:docs/guide.md", path: "docs/guide.md" },
          project,
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
      },
      {
        path: RUNTIME_GRAPH_EVENTS_PATH,
        payload: {
          content: "Register graph service code node.",
          context: { kind: "typescript_file", node_id: "code:file:src/graph.ts", path: "src/graph.ts" },
          project,
          source: "extractor:typescript-imports",
          type: "code_node",
        },
      },
      {
        path: RUNTIME_GRAPH_EVENTS_PATH,
        payload: {
          content: "Register doc link from README to guide.",
          context: { from_node_id: "doc:file:README.md", relation: "links_to", to_node_id: "doc:file:docs/guide.md" },
          project,
          source: "extractor:markdown-docs",
          type: "doc_edge",
        },
      },
      {
        path: RUNTIME_GRAPH_EVENTS_PATH,
        payload: {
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
        },
      },
    ] as const;

    for (const write of seedWrites) {
      const response = await httpRequest(write.path, {
        method: "POST",
        body: JSON.stringify(write.payload),
      });
      expect(response.status).toBe(201);
    }

    const snapshot = await httpRequest(`${RUNTIME_GRAPH_SNAPSHOT_PATH}?project=${encodeURIComponent(project)}`);
    expect(snapshot.status).toBe(200);
    const snapshotPayload = (await snapshot.json()) as Record<string, unknown>;
    expect(snapshotPayload).toMatchObject({
      front_door_action: "get_project_graph_snapshot",
      project,
      possibly_truncated: false,
    });
    expect((snapshotPayload.doc_nodes as Array<Record<string, unknown>>).length).toBe(2);
    expect((snapshotPayload.code_nodes as Array<Record<string, unknown>>).length).toBe(1);
    expect((snapshotPayload.bridge_edges as Array<Record<string, unknown>>).length).toBe(1);

    const history = await httpRequest(`${RUNTIME_GRAPH_HISTORY_PATH}?project=${encodeURIComponent(project)}&limit=2&offset=0`);
    expect(history.status).toBe(200);
    const historyPayload = (await history.json()) as { events: Array<{ type: string }>; has_more: boolean; history_limit: number; next_offset: number | null; front_door_action: string; possibly_truncated: boolean; project: string; replay_offset: number };
    expect(historyPayload).toMatchObject({
      front_door_action: "get_project_graph_history",
      has_more: true,
      history_limit: 2,
      next_offset: 2,
      possibly_truncated: true,
      project,
      replay_offset: 0,
    });
    expect(historyPayload.events.map((event) => event.type)).toEqual([
      "project_register",
      "doc_node",
    ]);

    const historyPage2 = await httpRequest(`${RUNTIME_GRAPH_HISTORY_PATH}?project=${encodeURIComponent(project)}&limit=2&offset=2`);
    expect(historyPage2.status).toBe(200);
    const historyPage2Payload = (await historyPage2.json()) as { events: Array<{ type: string }>; has_more: boolean; history_limit: number; next_offset: number | null; front_door_action: string; possibly_truncated: boolean; project: string; replay_offset: number };
    expect(historyPage2Payload).toMatchObject({
      front_door_action: "get_project_graph_history",
      has_more: true,
      history_limit: 2,
      next_offset: 4,
      possibly_truncated: true,
      project,
      replay_offset: 2,
    });
    expect(historyPage2Payload.events.map((event) => event.type)).toEqual([
      "doc_node",
      "code_node",
    ]);

    const historyPage3 = await httpRequest(`${RUNTIME_GRAPH_HISTORY_PATH}?project=${encodeURIComponent(project)}&limit=2&offset=4`);
    expect(historyPage3.status).toBe(200);
    const historyPage3Payload = (await historyPage3.json()) as { events: Array<{ type: string }>; has_more: boolean; history_limit: number; next_offset: number | null; front_door_action: string; possibly_truncated: boolean; project: string; replay_offset: number };
    expect(historyPage3Payload).toMatchObject({
      front_door_action: "get_project_graph_history",
      has_more: false,
      history_limit: 2,
      next_offset: null,
      possibly_truncated: false,
      project,
      replay_offset: 4,
    });
    expect(historyPage3Payload.events.map((event) => event.type)).toEqual([
      "doc_edge",
      "bridge_edge",
    ]);

    const gaps = await httpRequest(`${RUNTIME_GRAPH_GAPS_PATH}?project=${encodeURIComponent(project)}&limit=10`);
    expect(gaps.status).toBe(200);
    const gapsPayload = (await gaps.json()) as Record<string, unknown>;
    expect(gapsPayload).toMatchObject({
      front_door_action: "get_project_graph_gaps",
      gap_limit: 10,
      project,
      counts: {
        unbridged_code_nodes: 0,
        unbridged_doc_nodes: 1,
      },
    });
    expect(gapsPayload.unbridged_doc_nodes).toEqual([
      expect.objectContaining({
        context: expect.objectContaining({ node_id: "doc:file:docs/guide.md" }),
      }),
    ]);

    const neighborhood = await httpRequest(
      `${RUNTIME_GRAPH_NEIGHBORHOOD_PATH}?project=${encodeURIComponent(project)}&node_id=${encodeURIComponent("doc:file:README.md")}&limit=10`,
    );
    expect(neighborhood.status).toBe(200);
    const neighborhoodPayload = (await neighborhood.json()) as Record<string, unknown>;
    expect(neighborhoodPayload).toMatchObject({
      front_door_action: "get_project_graph_neighborhood",
      neighborhood_limit: 10,
      node_id: "doc:file:README.md",
      project,
      counts: {
        adjacent_edges: 2,
        neighbor_nodes: 2,
      },
    });
    expect(neighborhoodPayload.neighbor_nodes).toEqual([
      expect.objectContaining({ context: expect.objectContaining({ node_id: "doc:file:docs/guide.md" }) }),
      expect.objectContaining({ context: expect.objectContaining({ node_id: "code:file:src/graph.ts" }) }),
    ]);
  });
});
