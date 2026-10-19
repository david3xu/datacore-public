import { describe, expect, test } from "bun:test";

import { LIMIT_MAX } from "../../src/platform/contracts/bounds.ts";
import { GraphsService } from "../../src/features/graphs/service.ts";

describe("GraphsService snapshot", () => {
  test("returns a project-scoped graph snapshot grouped by event family", async () => {
    const listCalls: Array<Record<string, unknown>> = [];
    const events = [
      {
        content: "Register project envelope.",
        context: { project_label: "Project A" },
        eventId: "event-project-register-1",
        project: "project-a",
        source: "human:claude-desktop",
        timestamp: "2026-05-10T11:20:00.000Z",
        type: "project_register",
      },
      {
        content: "Register markdown document node.",
        context: { kind: "markdown_document", node_id: "doc:file:README.md", path: "README.md" },
        eventId: "event-doc-node-1",
        project: "project-a",
        source: "extractor:markdown-docs",
        timestamp: "2026-05-10T11:21:00.000Z",
        type: "doc_node",
      },
      {
        content: "Register markdown document edge.",
        context: { from_node_id: "doc:file:README.md", relation: "links_to", to_node_id: "doc:file:SETUP.md" },
        eventId: "event-doc-edge-1",
        project: "project-a",
        source: "extractor:markdown-docs",
        timestamp: "2026-05-10T11:21:10.000Z",
        type: "doc_edge",
      },
      {
        content: "Register code node.",
        context: { kind: "typescript_file", node_id: "code:file:src/a.ts", path: "src/a.ts" },
        eventId: "event-code-node-1",
        project: "project-a",
        source: "extractor:typescript-imports",
        timestamp: "2026-05-10T11:21:20.000Z",
        type: "code_node",
      },
      {
        content: "Register code edge.",
        context: { from_node_id: "code:file:src/a.ts", relation: "imports", to_node_id: "code:file:src/b.ts" },
        eventId: "event-code-edge-1",
        project: "project-a",
        source: "extractor:typescript-imports",
        timestamp: "2026-05-10T11:21:30.000Z",
        type: "code_edge",
      },
      {
        content: "Register bridge edge.",
        context: {
          from_node_id: "doc:file:README.md",
          from_node_kind: "doc",
          relation: "references_code",
          to_node_id: "code:file:src/a.ts",
          to_node_kind: "code",
        },
        eventId: "event-bridge-edge-1",
        project: "project-a",
        source: "extractor:markdown-docs",
        timestamp: "2026-05-10T11:21:40.000Z",
        type: "bridge_edge",
      },
    ];
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading a graph snapshot");
      },
      async listEvents(input: Record<string, unknown>) {
        listCalls.push(input);
        return {
          count: events.filter((event) => event.type === input.type).length,
          project: "project-a",
          results: events.filter((event) => event.type === input.type),
        };
      },
    });

    const result = await service.getProjectGraphSnapshot({ project: "project-a" });

    expect(listCalls).toEqual([
      { limit: LIMIT_MAX, project: "project-a", type: "project_register" },
      { limit: LIMIT_MAX, project: "project-a", type: "doc_node" },
      { limit: LIMIT_MAX, project: "project-a", type: "doc_edge" },
      { limit: LIMIT_MAX, project: "project-a", type: "code_node" },
      { limit: LIMIT_MAX, project: "project-a", type: "code_edge" },
      { limit: LIMIT_MAX, project: "project-a", type: "bridge_edge" },
    ]);

    expect(result).toEqual({
      bridge_edges: [
        {
          content: "Register bridge edge.",
          context: {
            from_node_id: "doc:file:README.md",
            from_node_kind: "doc",
            relation: "references_code",
            to_node_id: "code:file:src/a.ts",
            to_node_kind: "code",
          },
          event_id: "event-bridge-edge-1",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T11:21:40.000Z",
          type: "bridge_edge",
        },
      ],
      code_edges: [
        {
          content: "Register code edge.",
          context: { from_node_id: "code:file:src/a.ts", relation: "imports", to_node_id: "code:file:src/b.ts" },
          event_id: "event-code-edge-1",
          project: "project-a",
          source: "extractor:typescript-imports",
          timestamp: "2026-05-10T11:21:30.000Z",
          type: "code_edge",
        },
      ],
      code_nodes: [
        {
          content: "Register code node.",
          context: { kind: "typescript_file", node_id: "code:file:src/a.ts", path: "src/a.ts" },
          event_id: "event-code-node-1",
          project: "project-a",
          source: "extractor:typescript-imports",
          timestamp: "2026-05-10T11:21:20.000Z",
          type: "code_node",
        },
      ],
      counts: {
        bridge_edges: 1,
        code_edges: 1,
        code_nodes: 1,
        doc_edges: 1,
        doc_nodes: 1,
        project_register: 1,
      },
      doc_edges: [
        {
          content: "Register markdown document edge.",
          context: { from_node_id: "doc:file:README.md", relation: "links_to", to_node_id: "doc:file:SETUP.md" },
          event_id: "event-doc-edge-1",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T11:21:10.000Z",
          type: "doc_edge",
        },
      ],
      doc_nodes: [
        {
          content: "Register markdown document node.",
          context: { kind: "markdown_document", node_id: "doc:file:README.md", path: "README.md" },
          event_id: "event-doc-node-1",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T11:21:00.000Z",
          type: "doc_node",
        },
      ],
      front_door_action: "get_project_graph_snapshot",
      possibly_truncated: false,
      project: "project-a",
      project_register: [
        {
          content: "Register project envelope.",
          context: { project_label: "Project A" },
          event_id: "event-project-register-1",
          project: "project-a",
          source: "human:claude-desktop",
          timestamp: "2026-05-10T11:20:00.000Z",
          type: "project_register",
        },
      ],
      snapshot_event_limit_per_family: LIMIT_MAX,
      snapshot_generated_at: expect.any(String),
    });
  });

  test("prefers the first materialized graph event project when project_register is absent", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading a graph snapshot");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "doc_node") {
          return {
            count: 1,
            project: "*",
            results: [
              {
                content: "Register markdown document node.",
                context: { kind: "markdown_document", node_id: "doc:file:README.md", path: "README.md" },
                eventId: "event-doc-node-1",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:21:00.000Z",
                type: "doc_node",
              },
            ],
          };
        }

        return {
          count: 0,
          project: "*",
          results: [],
        };
      },
    });

    const result = await service.getProjectGraphSnapshot({});

    expect(result).toMatchObject({
      project: "project-a",
      project_register: [],
      doc_nodes: [
        expect.objectContaining({
          event_id: "event-doc-node-1",
          project: "project-a",
          type: "doc_node",
        }),
      ],
    });
  });

  test("coalesces repeated snapshot node histories to the latest node per node id", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading a graph snapshot");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "doc_node") {
          return {
            count: 3,
            project: "project-a",
            results: [
              {
                content: "Older README doc node.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "event-doc-node-1",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:01:00.000Z",
                type: "doc_node",
              },
              {
                content: "Latest README doc node.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "event-doc-node-3",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:03:00.000Z",
                type: "doc_node",
              },
              {
                content: "SETUP doc node.",
                context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
                eventId: "event-doc-node-2",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:02:00.000Z",
                type: "doc_node",
              },
            ],
          };
        }

        return {
          count: 0,
          project: "project-a",
          results: [],
        };
      },
    });

    const result = await service.getProjectGraphSnapshot({ project: "project-a" });

    expect(result.doc_nodes).toEqual([
      expect.objectContaining({ event_id: "event-doc-node-2", timestamp: "2026-05-10T11:02:00.000Z" }),
      expect.objectContaining({ event_id: "event-doc-node-3", timestamp: "2026-05-10T11:03:00.000Z" }),
    ]);
    expect(result.counts.doc_nodes).toBe(2);
  });

  test("sorts snapshot event families deterministically by timestamp and event id", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading a graph snapshot");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "doc_node") {
          return {
            count: 3,
            project: "project-a",
            results: [
              {
                content: "Later doc node.",
                context: { node_id: "doc:file:LATER.md", path: "LATER.md" },
                eventId: "event-doc-node-3",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:03:00.000Z",
                type: "doc_node",
              },
              {
                content: "Earlier doc node with later event id.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "event-doc-node-2",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:01:00.000Z",
                type: "doc_node",
              },
              {
                content: "Earlier doc node with earlier event id.",
                context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
                eventId: "event-doc-node-1",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:01:00.000Z",
                type: "doc_node",
              },
            ],
          };
        }

        return {
          count: 0,
          project: "project-a",
          results: [],
        };
      },
    });

    const result = await service.getProjectGraphSnapshot({ project: "project-a" });

    expect(result.doc_nodes).toEqual([
      expect.objectContaining({ event_id: "event-doc-node-1", timestamp: "2026-05-10T11:01:00.000Z" }),
      expect.objectContaining({ event_id: "event-doc-node-2", timestamp: "2026-05-10T11:01:00.000Z" }),
      expect.objectContaining({ event_id: "event-doc-node-3", timestamp: "2026-05-10T11:03:00.000Z" }),
    ]);
  });

  test("surfaces when a graph snapshot may be truncated by the per-family read limit", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading a graph snapshot");
      },
      async listEvents(input: Record<string, unknown>) {
        const results = input.type === "doc_node"
          ? Array.from({ length: LIMIT_MAX }, (_, index) => ({
              content: `Register doc node ${index}.`,
              eventId: `event-doc-node-${index}`,
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:21:00.000Z",
              type: "doc_node",
            }))
          : [];
        return {
          count: results.length,
          project: "project-a",
          results,
        };
      },
    });

    const result = await service.getProjectGraphSnapshot({ project: "project-a" });

    expect(result).toMatchObject({
      counts: {
        bridge_edges: 0,
        code_edges: 0,
        code_nodes: 0,
        doc_edges: 0,
        doc_nodes: LIMIT_MAX,
        project_register: 0,
      },
      possibly_truncated: true,
      snapshot_event_limit_per_family: LIMIT_MAX,
    });
  });
});
