import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildGraphDashboardData } from "@datacore/observability/dashboard-graph-contract";
import { collectGraphDashboardData } from "./dashboard-graph.ts";

const tempDirs: string[] = [];
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function mkBundle(): string {
  const dir = mkdtempSync(join(tmpdir(), "dc-graph-dashboard-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "generated"), { recursive: true });
  writeFileSync(join(dir, "generated/client-tokens.env"), "CLAUDE_DESKTOP_TOKEN=test-token\n", "utf8");
  return dir;
}

describe("collectGraphDashboardData", () => {
  test("passes selected replay and neighborhood options through to Runtime graph HTTP reads", async () => {
    const bundleDir = mkBundle();
    const calls: string[] = [];

    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);

      if (url.includes("/api/v1/graph/snapshot")) {
        return Response.json({ counts: {}, front_door_action: "get_project_graph_snapshot" });
      }
      if (url.includes("/api/v1/graph/history")) {
        return Response.json({
          events: [],
          front_door_action: "get_project_graph_history",
          has_more: false,
          history_limit: 50,
          next_offset: null,
          possibly_truncated: false,
          replay_offset: 0,
        });
      }
      if (url.includes("/api/v1/graph/gaps")) {
        return Response.json({
          counts: { unbridged_doc_nodes: 1, unbridged_code_nodes: 0 },
          front_door_action: "get_project_graph_gaps",
          unbridged_doc_nodes: [
            {
              context: { node_id: "doc:file:README.md" },
              type: "doc_node",
            },
          ],
          unbridged_code_nodes: [],
        });
      }
      if (url.includes("/api/v1/graph/neighborhood")) {
        return Response.json({ center: null, front_door_action: "get_project_graph_neighborhood", node_id: "code:file:src/features/graphs/service.ts" });
      }
      throw new Error(`Unexpected graph HTTP url: ${url}`);
    }) as typeof fetch;

    const result = await collectGraphDashboardData(
      "datacore-platform",
      bundleDir,
      {
        DATACORE_HTTP_PORT: "43123",
      },
      {
        historyLimit: 50,
        neighborhoodLimit: 24,
        nodeId: "code:file:src/features/graphs/service.ts",
      },
    );

    expect(calls).toEqual([
      "http://127.0.0.1:43123/api/v1/graph/snapshot?project=datacore-platform",
      "http://127.0.0.1:43123/api/v1/graph/history?project=datacore-platform&limit=50&offset=0",
      "http://127.0.0.1:43123/api/v1/graph/gaps?project=datacore-platform&limit=10",
      "http://127.0.0.1:43123/api/v1/graph/neighborhood?project=datacore-platform&limit=24&node_id=code%3Afile%3Asrc%2Ffeatures%2Fgraphs%2Fservice.ts",
    ]);

    expect(result).toMatchObject({
      graph: {
        seed_node_id: "code:file:src/features/graphs/service.ts",
      },
    });
  });

  test("falls back to the first unbridged gap node when no node is selected", async () => {
    const bundleDir = mkBundle();
    const calls: string[] = [];

    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);

      if (url.includes("/api/v1/graph/snapshot")) {
        return Response.json({ counts: {}, front_door_action: "get_project_graph_snapshot" });
      }
      if (url.includes("/api/v1/graph/history")) {
        return Response.json({
          events: [],
          front_door_action: "get_project_graph_history",
          has_more: false,
          history_limit: 10,
          next_offset: null,
          possibly_truncated: false,
          replay_offset: 0,
        });
      }
      if (url.includes("/api/v1/graph/gaps")) {
        return Response.json({
          counts: { unbridged_doc_nodes: 1, unbridged_code_nodes: 0 },
          front_door_action: "get_project_graph_gaps",
          unbridged_doc_nodes: [
            {
              context: { node_id: "doc:file:README.md" },
              type: "doc_node",
            },
          ],
          unbridged_code_nodes: [],
        });
      }
      if (url.includes("/api/v1/graph/neighborhood")) {
        return Response.json({ center: null, front_door_action: "get_project_graph_neighborhood", node_id: "doc:file:README.md" });
      }
      throw new Error(`Unexpected graph HTTP url: ${url}`);
    }) as typeof fetch;

    const result = await collectGraphDashboardData(
      "datacore-platform",
      bundleDir,
      {
        DATACORE_HTTP_PORT: "43123",
      },
      {
        historyLimit: 10,
        neighborhoodLimit: 6,
      },
    );

    expect(calls.at(-1)).toBe(
      "http://127.0.0.1:43123/api/v1/graph/neighborhood?project=datacore-platform&limit=6&node_id=doc%3Afile%3AREADME.md",
    );
    expect(result).toMatchObject({
      graph: {
        seed_node_id: "doc:file:README.md",
      },
    });
  });

  test("builds derived replay-first dashboard metrics", () => {
    const payload = buildGraphDashboardData({
      history: {
        events: [
          { source: "human:claude-desktop", type: "project_register" },
          { source: "extractor:markdown-docs", type: "doc_node" },
          { source: "extractor:typescript-imports", type: "code_node" },
        ],
        has_more: true,
        next_offset: 3,
      },
      gaps: {
        counts: { unbridged_doc_nodes: 1, unbridged_code_nodes: 0 },
      },
      neighborhood: null,
      seedNodeId: null,
      snapshot: {
        counts: { project_register: 1, doc_nodes: 2, code_nodes: 1, bridge_edges: 1 },
      },
    });

    expect(payload.graph.metrics).toEqual({
      coverage_gap_count: 1,
      history_event_count: 3,
      history_source_count: 3,
      history_type_count: 3,
      visible_event_count: 5,
    });
  });

  test("paginates history across multiple HTTP pages", async () => {
    const bundleDir = mkBundle();
    const calls: string[] = [];

    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);

      if (url.includes("/api/v1/graph/snapshot")) {
        return Response.json({ counts: {}, front_door_action: "get_project_graph_snapshot" });
      }
      if (url.includes("/api/v1/graph/history") && url.includes("offset=0")) {
        return Response.json({
          events: [{ type: "project_register" }, { type: "doc_node" }],
          front_door_action: "get_project_graph_history",
          has_more: true,
          history_limit: 2,
          next_offset: 2,
          possibly_truncated: true,
          replay_offset: 0,
        });
      }
      if (url.includes("/api/v1/graph/history") && url.includes("offset=2")) {
        return Response.json({
          events: [{ type: "code_node" }],
          front_door_action: "get_project_graph_history",
          has_more: false,
          history_limit: 1,
          next_offset: null,
          possibly_truncated: false,
          replay_offset: 2,
        });
      }
      if (url.includes("/api/v1/graph/gaps")) {
        return Response.json({ counts: { unbridged_doc_nodes: 0, unbridged_code_nodes: 0 }, unbridged_doc_nodes: [], unbridged_code_nodes: [] });
      }
      throw new Error(`Unexpected graph HTTP url: ${url}`);
    }) as typeof fetch;

    const result = await collectGraphDashboardData(
      "datacore-platform",
      bundleDir,
      { DATACORE_HTTP_PORT: "43123" },
      { historyLimit: 3 },
    );

    expect(result).toMatchObject({
      graph: {
        history: {
          events: [
            { type: "project_register" },
            { type: "doc_node" },
            { type: "code_node" },
          ],
          has_more: false,
          history_limit: 3,
          replay_offset: 0,
        },
        metrics: {
          history_event_count: 3,
        },
      },
    });
    expect(calls).toContain("http://127.0.0.1:43123/api/v1/graph/history?project=datacore-platform&limit=3&offset=0");
    expect(calls).toContain("http://127.0.0.1:43123/api/v1/graph/history?project=datacore-platform&limit=1&offset=2");
  });
});
