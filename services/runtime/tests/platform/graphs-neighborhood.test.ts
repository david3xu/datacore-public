import { describe, expect, test } from "bun:test";

import { GraphsService } from "../../src/features/graphs/service.ts";

describe("GraphsService neighborhood", () => {
  test("returns center node, adjacent edges, and neighbor nodes for one graph node", async () => {
    const listCalls: Array<Record<string, unknown>> = [];
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph neighborhood");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph neighborhood");
      },
      async listEvents(input: Record<string, unknown>) {
        listCalls.push(input);
        if (input.type === "doc_node") {
          return {
            count: 2,
            project: "project-a",
            results: [
              {
                content: "Register README doc node.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "11111111-1111-4111-8111-111111111111",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:00:00.000Z",
                type: "doc_node",
              },
              {
                content: "Register SETUP doc node.",
                context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
                eventId: "22222222-2222-4222-8222-222222222222",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:01:00.000Z",
                type: "doc_node",
              },
            ],
          };
        }
        if (input.type === "code_node") {
          return {
            count: 2,
            project: "project-a",
            results: [
              {
                content: "Register graph service code node.",
                context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
                eventId: "33333333-3333-4333-8333-333333333333",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:02:00.000Z",
                type: "code_node",
              },
              {
                content: "Register graph tests code node.",
                context: { node_id: "code:file:tests/platform/graphs.test.ts", path: "tests/platform/graphs.test.ts" },
                eventId: "44444444-4444-4444-8444-444444444444",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:03:00.000Z",
                type: "code_node",
              },
            ],
          };
        }
        if (input.type === "doc_edge") {
          return {
            count: 1,
            project: "project-a",
            results: [
              {
                content: "README links to SETUP.",
                context: {
                  from_node_id: "doc:file:README.md",
                  relation: "links_to",
                  to_node_id: "doc:file:SETUP.md",
                },
                eventId: "55555555-5555-4555-8555-555555555555",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:04:00.000Z",
                type: "doc_edge",
              },
            ],
          };
        }
        if (input.type === "code_edge") {
          return {
            count: 1,
            project: "project-a",
            results: [
              {
                content: "Graph service imports graph tests.",
                context: {
                  from_node_id: "code:file:src/features/graphs/service.ts",
                  relation: "imports",
                  to_node_id: "code:file:tests/platform/graphs.test.ts",
                },
                eventId: "66666666-6666-4666-8666-666666666666",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:05:00.000Z",
                type: "code_edge",
              },
            ],
          };
        }
        return {
          count: 1,
          project: "project-a",
          results: [
            {
              content: "README references graph service.",
              context: {
                from_node_id: "doc:file:README.md",
                from_node_kind: "doc",
                relation: "references_code",
                to_node_id: "code:file:src/features/graphs/service.ts",
                to_node_kind: "code",
              },
              eventId: "77777777-7777-4777-8777-777777777777",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:06:00.000Z",
              type: "bridge_edge",
            },
          ],
        };
      },
    });

    const result = await service.getProjectGraphNeighborhood({
      limit: 10,
      nodeId: "doc:file:README.md",
      project: "project-a",
    });

    expect(listCalls).toEqual([
      { limit: 100, project: "project-a", since: undefined, source: undefined, type: "doc_node", until: undefined },
      { limit: 100, project: "project-a", since: undefined, source: undefined, type: "code_node", until: undefined },
      { limit: 100, project: "project-a", since: undefined, source: undefined, type: "doc_edge", until: undefined },
      { limit: 100, project: "project-a", since: undefined, source: undefined, type: "code_edge", until: undefined },
      { limit: 100, project: "project-a", since: undefined, source: undefined, type: "bridge_edge", until: undefined },
    ]);

    expect(result).toEqual({
      adjacent_edges: [
        {
          content: "README links to SETUP.",
          context: {
            from_node_id: "doc:file:README.md",
            relation: "links_to",
            to_node_id: "doc:file:SETUP.md",
          },
          event_id: "55555555-5555-4555-8555-555555555555",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T11:04:00.000Z",
          type: "doc_edge",
        },
        {
          content: "README references graph service.",
          context: {
            from_node_id: "doc:file:README.md",
            from_node_kind: "doc",
            relation: "references_code",
            to_node_id: "code:file:src/features/graphs/service.ts",
            to_node_kind: "code",
          },
          event_id: "77777777-7777-4777-8777-777777777777",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T11:06:00.000Z",
          type: "bridge_edge",
        },
      ],
      center: {
        content: "Register README doc node.",
        context: { node_id: "doc:file:README.md", path: "README.md" },
        event_id: "11111111-1111-4111-8111-111111111111",
        project: "project-a",
        source: "extractor:markdown-docs",
        timestamp: "2026-05-10T11:00:00.000Z",
        type: "doc_node",
      },
      counts: {
        adjacent_edges: 2,
        neighbor_nodes: 2,
      },
      front_door_action: "get_project_graph_neighborhood",
      neighbor_nodes: [
        {
          content: "Register SETUP doc node.",
          context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
          event_id: "22222222-2222-4222-8222-222222222222",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T11:01:00.000Z",
          type: "doc_node",
        },
        {
          content: "Register graph service code node.",
          context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
          event_id: "33333333-3333-4333-8333-333333333333",
          project: "project-a",
          source: "extractor:typescript-imports",
          timestamp: "2026-05-10T11:02:00.000Z",
          type: "code_node",
        },
      ],
      neighborhood_limit: 10,
      node_id: "doc:file:README.md",
      project: "project-a",
    });
  });

  test("coalesces repeated node histories to the latest center and neighbor nodes", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph neighborhood");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph neighborhood");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "doc_node") {
          return {
            count: 0,
            project: "project-a",
            results: [],
          };
        }
        if (input.type === "code_node") {
          return {
            count: 4,
            project: "project-a",
            results: [
              {
                content: "Older graph service code node.",
                context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
                eventId: "88888888-8888-4888-8888-888888888888",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:02:00.000Z",
                type: "code_node",
              },
              {
                content: "Latest graph service code node.",
                context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
                eventId: "89898989-8989-4898-8898-898989898989",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:06:00.000Z",
                type: "code_node",
              },
              {
                content: "Older graph tests code node.",
                context: { node_id: "code:file:tests/platform/graphs.test.ts", path: "tests/platform/graphs.test.ts" },
                eventId: "99999999-9999-4999-8999-999999999999",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:03:00.000Z",
                type: "code_node",
              },
              {
                content: "Latest graph tests code node.",
                context: { node_id: "code:file:tests/platform/graphs.test.ts", path: "tests/platform/graphs.test.ts" },
                eventId: "9a9a9a9a-9a9a-49a9-89a9-9a9a9a9a9a9a",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:07:00.000Z",
                type: "code_node",
              },
            ],
          };
        }
        if (input.type === "doc_edge") {
          return { count: 0, project: "project-a", results: [] };
        }
        if (input.type === "code_edge") {
          return {
            count: 1,
            project: "project-a",
            results: [
              {
                content: "Graph service imports graph tests.",
                context: {
                  from_node_id: "code:file:src/features/graphs/service.ts",
                  relation: "imports",
                  to_node_id: "code:file:tests/platform/graphs.test.ts",
                },
                eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:05:00.000Z",
                type: "code_edge",
              },
            ],
          };
        }
        return { count: 0, project: "project-a", results: [] };
      },
    });

    const result = await service.getProjectGraphNeighborhood({
      limit: 1,
      nodeId: "code:file:src/features/graphs/service.ts",
      project: "project-a",
    });

    expect(result).toEqual({
      adjacent_edges: [
        {
          content: "Graph service imports graph tests.",
          context: {
            from_node_id: "code:file:src/features/graphs/service.ts",
            relation: "imports",
            to_node_id: "code:file:tests/platform/graphs.test.ts",
          },
          event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          project: "project-a",
          source: "extractor:typescript-imports",
          timestamp: "2026-05-10T11:05:00.000Z",
          type: "code_edge",
        },
      ],
      center: {
        content: "Latest graph service code node.",
        context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
        event_id: "89898989-8989-4898-8898-898989898989",
        project: "project-a",
        source: "extractor:typescript-imports",
        timestamp: "2026-05-10T11:06:00.000Z",
        type: "code_node",
      },
      counts: {
        adjacent_edges: 1,
        neighbor_nodes: 1,
      },
      front_door_action: "get_project_graph_neighborhood",
      neighbor_nodes: [
        {
          content: "Latest graph tests code node.",
          context: { node_id: "code:file:tests/platform/graphs.test.ts", path: "tests/platform/graphs.test.ts" },
          event_id: "9a9a9a9a-9a9a-49a9-89a9-9a9a9a9a9a9a",
          project: "project-a",
          source: "extractor:typescript-imports",
          timestamp: "2026-05-10T11:07:00.000Z",
          type: "code_node",
        },
      ],
      neighborhood_limit: 1,
      node_id: "code:file:src/features/graphs/service.ts",
      project: "project-a",
    });
  });

  test("sorts neighborhood edges and neighbor nodes deterministically", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph neighborhood");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph neighborhood");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "doc_node") {
          return {
            count: 2,
            project: "project-a",
            results: [
              {
                content: "Later doc neighbor.",
                context: { node_id: "doc:file:LATER.md", path: "LATER.md" },
                eventId: "b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:04:00.000Z",
                type: "doc_node",
              },
              {
                content: "Earlier doc neighbor.",
                context: { node_id: "doc:file:EARLY.md", path: "EARLY.md" },
                eventId: "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:01:00.000Z",
                type: "doc_node",
              },
            ],
          };
        }
        if (input.type === "code_node") {
          return {
            count: 1,
            project: "project-a",
            results: [
              {
                content: "Center code node.",
                context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
                eventId: "c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:00:00.000Z",
                type: "code_node",
              },
            ],
          };
        }
        if (input.type === "doc_edge") {
          return {
            count: 2,
            project: "project-a",
            results: [
              {
                content: "Later doc edge.",
                context: {
                  from_node_id: "code:file:src/features/graphs/service.ts",
                  relation: "documents",
                  to_node_id: "doc:file:LATER.md",
                },
                eventId: "e2e2e2e2-e2e2-42e2-82e2-e2e2e2e2e2e2",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:06:00.000Z",
                type: "doc_edge",
              },
              {
                content: "Earlier doc edge.",
                context: {
                  from_node_id: "code:file:src/features/graphs/service.ts",
                  relation: "documents",
                  to_node_id: "doc:file:EARLY.md",
                },
                eventId: "d2d2d2d2-d2d2-42d2-82d2-d2d2d2d2d2d2",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:02:00.000Z",
                type: "doc_edge",
              },
            ],
          };
        }
        if (input.type === "code_edge") {
          return { count: 0, project: "project-a", results: [] };
        }
        return { count: 0, project: "project-a", results: [] };
      },
    });

    const result = await service.getProjectGraphNeighborhood({
      limit: 10,
      nodeId: "code:file:src/features/graphs/service.ts",
      project: "project-a",
    });

    expect(result.adjacent_edges).toEqual([
      expect.objectContaining({ event_id: "d2d2d2d2-d2d2-42d2-82d2-d2d2d2d2d2d2", timestamp: "2026-05-10T11:02:00.000Z" }),
      expect.objectContaining({ event_id: "e2e2e2e2-e2e2-42e2-82e2-e2e2e2e2e2e2", timestamp: "2026-05-10T11:06:00.000Z" }),
    ]);
    expect(result.neighbor_nodes).toEqual([
      expect.objectContaining({ event_id: "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1", timestamp: "2026-05-10T11:01:00.000Z" }),
      expect.objectContaining({ event_id: "b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1", timestamp: "2026-05-10T11:04:00.000Z" }),
    ]);
  });

  test("resolves graph neighborhood project from materialized events when source project labels are wildcarded", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph neighborhood");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph neighborhood");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "code_node") {
          return {
            count: 1,
            project: "*",
            results: [
              {
                content: "Center code node.",
                context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
                eventId: "f1f1f1f1-f1f1-41f1-81f1-f1f1f1f1f1f1",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:00:00.000Z",
                type: "code_node",
              },
            ],
          };
        }
        return { count: 0, project: "*", results: [] };
      },
    });

    const result = await service.getProjectGraphNeighborhood({
      limit: 10,
      nodeId: "code:file:src/features/graphs/service.ts",
    });

    expect(result.project).toBe("project-a");
  });
});
