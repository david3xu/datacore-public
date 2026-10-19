import { describe, expect, test } from "bun:test";

import { GraphsService } from "../../src/features/graphs/service.ts";

describe("GraphsService gaps", () => {
  test("returns unbridged doc and code nodes for project graph coverage gaps", async () => {
    const listCalls: Array<Record<string, unknown>> = [];
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph gaps");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph gaps");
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
                context: { kind: "markdown_document", node_id: "doc:file:README.md", path: "README.md" },
                eventId: "11111111-1111-4111-8111-111111111111",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:00:00.000Z",
                type: "doc_node",
              },
              {
                content: "Register SETUP doc node.",
                context: { kind: "markdown_document", node_id: "doc:file:SETUP.md", path: "SETUP.md" },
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
                context: { kind: "typescript_file", node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
                eventId: "33333333-3333-4333-8333-333333333333",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:02:00.000Z",
                type: "code_node",
              },
              {
                content: "Register graph tests code node.",
                context: { kind: "typescript_file", node_id: "code:file:tests/platform/graphs.test.ts", path: "tests/platform/graphs.test.ts" },
                eventId: "44444444-4444-4444-8444-444444444444",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:03:00.000Z",
                type: "code_node",
              },
            ],
          };
        }
        return {
          count: 2,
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
              eventId: "55555555-5555-4555-8555-555555555555",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:04:00.000Z",
              type: "bridge_edge",
            },
            {
              content: "SETUP references graph tests.",
              context: {
                from_node_id: "doc:file:SETUP.md",
                from_node_kind: "doc",
                relation: "references_code",
                to_node_id: "code:file:tests/platform/graphs.test.ts",
                to_node_kind: "code",
              },
              eventId: "66666666-6666-4666-8666-666666666666",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:05:00.000Z",
              type: "bridge_edge",
            },
          ],
        };
      },
    });

    const result = await service.getProjectGraphGaps({
      limit: 10,
      project: "project-a",
    });

    expect(listCalls).toEqual([
      { limit: 100, project: "project-a", since: undefined, source: undefined, type: "doc_node", until: undefined },
      { limit: 100, project: "project-a", since: undefined, source: undefined, type: "code_node", until: undefined },
      { limit: 100, project: "project-a", since: undefined, source: undefined, type: "bridge_edge", until: undefined },
    ]);

    expect(result).toEqual({
      counts: {
        unbridged_code_nodes: 0,
        unbridged_doc_nodes: 0,
      },
      front_door_action: "get_project_graph_gaps",
      gap_limit: 10,
      project: "project-a",
      unbridged_code_nodes: [],
      unbridged_doc_nodes: [],
    });
  });

  test("surfaces only nodes without bridge edges and respects the gap limit", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph gaps");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph gaps");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "doc_node") {
          return {
            count: 3,
            project: "project-a",
            results: [
              {
                content: "Register README doc node.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "77777777-7777-4777-8777-777777777777",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:00:00.000Z",
                type: "doc_node",
              },
              {
                content: "Register SETUP doc node.",
                context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
                eventId: "88888888-8888-4888-8888-888888888888",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:01:00.000Z",
                type: "doc_node",
              },
              {
                content: "Register API doc node.",
                context: { node_id: "doc:file:API.md", path: "API.md" },
                eventId: "99999999-9999-4999-8999-999999999999",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:02:00.000Z",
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
                eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:03:00.000Z",
                type: "code_node",
              },
              {
                content: "Register graph tests code node.",
                context: { node_id: "code:file:tests/platform/graphs.test.ts", path: "tests/platform/graphs.test.ts" },
                eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:04:00.000Z",
                type: "code_node",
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
              eventId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:05:00.000Z",
              type: "bridge_edge",
            },
          ],
        };
      },
    });

    const result = await service.getProjectGraphGaps({
      limit: 1,
      project: "project-a",
    });

    expect(result).toEqual({
      counts: {
        unbridged_code_nodes: 1,
        unbridged_doc_nodes: 2,
      },
      front_door_action: "get_project_graph_gaps",
      gap_limit: 1,
      project: "project-a",
      unbridged_code_nodes: [
        {
          content: "Register graph tests code node.",
          context: { node_id: "code:file:tests/platform/graphs.test.ts", path: "tests/platform/graphs.test.ts" },
          event_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          project: "project-a",
          source: "extractor:typescript-imports",
          timestamp: "2026-05-10T11:04:00.000Z",
          type: "code_node",
        },
      ],
      unbridged_doc_nodes: [
        {
          content: "Register SETUP doc node.",
          context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
          event_id: "88888888-8888-4888-8888-888888888888",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T11:01:00.000Z",
          type: "doc_node",
        },
      ],
    });
  });

  test("coalesces repeated node events to the latest unbridged node per node id", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph gaps");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph gaps");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "doc_node") {
          return {
            count: 2,
            project: "project-a",
            results: [
              {
                content: "Older README doc node.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:00:00.000Z",
                type: "doc_node",
              },
              {
                content: "Latest README doc node.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:05:00.000Z",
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
                content: "Older graph service code node.",
                context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
                eventId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:01:00.000Z",
                type: "code_node",
              },
              {
                content: "Latest graph service code node.",
                context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
                eventId: "abababab-abab-4bab-8bab-abababababab",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:06:00.000Z",
                type: "code_node",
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

    const result = await service.getProjectGraphGaps({
      limit: 10,
      project: "project-a",
    });

    expect(result).toEqual({
      counts: {
        unbridged_code_nodes: 1,
        unbridged_doc_nodes: 1,
      },
      front_door_action: "get_project_graph_gaps",
      gap_limit: 10,
      project: "project-a",
      unbridged_code_nodes: [
        {
          content: "Latest graph service code node.",
          context: { node_id: "code:file:src/features/graphs/service.ts", path: "src/features/graphs/service.ts" },
          event_id: "abababab-abab-4bab-8bab-abababababab",
          project: "project-a",
          source: "extractor:typescript-imports",
          timestamp: "2026-05-10T11:06:00.000Z",
          type: "code_node",
        },
      ],
      unbridged_doc_nodes: [
        {
          content: "Latest README doc node.",
          context: { node_id: "doc:file:README.md", path: "README.md" },
          event_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T11:05:00.000Z",
          type: "doc_node",
        },
      ],
    });
  });

  test("sorts unbridged graph gap outputs deterministically by timestamp and event id", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph gaps");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph gaps");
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
                eventId: "12121212-1212-4121-8121-121212121212",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:03:00.000Z",
                type: "doc_node",
              },
              {
                content: "Earlier doc node with later event id.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "23232323-2323-4232-8232-232323232323",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:01:00.000Z",
                type: "doc_node",
              },
              {
                content: "Earlier doc node with earlier event id.",
                context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
                eventId: "13131313-1313-4131-8131-131313131313",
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
            count: 3,
            project: "project-a",
            results: [
              {
                content: "Later code node.",
                context: { node_id: "code:file:src/later.ts", path: "src/later.ts" },
                eventId: "34343434-3434-4343-8343-343434343434",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:04:00.000Z",
                type: "code_node",
              },
              {
                content: "Earlier code node with later event id.",
                context: { node_id: "code:file:src/readme.ts", path: "src/readme.ts" },
                eventId: "45454545-4545-4454-8454-454545454545",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:02:00.000Z",
                type: "code_node",
              },
              {
                content: "Earlier code node with earlier event id.",
                context: { node_id: "code:file:src/setup.ts", path: "src/setup.ts" },
                eventId: "24242424-2424-4242-8242-242424242424",
                project: "project-a",
                source: "extractor:typescript-imports",
                timestamp: "2026-05-10T11:02:00.000Z",
                type: "code_node",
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

    const result = await service.getProjectGraphGaps({
      limit: 10,
      project: "project-a",
    });

    expect(result.unbridged_doc_nodes).toEqual([
      expect.objectContaining({ event_id: "13131313-1313-4131-8131-131313131313", timestamp: "2026-05-10T11:01:00.000Z" }),
      expect.objectContaining({ event_id: "23232323-2323-4232-8232-232323232323", timestamp: "2026-05-10T11:01:00.000Z" }),
      expect.objectContaining({ event_id: "12121212-1212-4121-8121-121212121212", timestamp: "2026-05-10T11:03:00.000Z" }),
    ]);
    expect(result.unbridged_code_nodes).toEqual([
      expect.objectContaining({ event_id: "24242424-2424-4242-8242-242424242424", timestamp: "2026-05-10T11:02:00.000Z" }),
      expect.objectContaining({ event_id: "45454545-4545-4454-8454-454545454545", timestamp: "2026-05-10T11:02:00.000Z" }),
      expect.objectContaining({ event_id: "34343434-3434-4343-8343-343434343434", timestamp: "2026-05-10T11:04:00.000Z" }),
    ]);
  });

  test("resolves graph gap project from materialized events when source project labels are wildcarded", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph gaps");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph gaps");
      },
      async listEvents(input: Record<string, unknown>) {
        if (input.type === "doc_node") {
          return {
            count: 1,
            project: "*",
            results: [
              {
                content: "Unbridged README doc node.",
                context: { node_id: "doc:file:README.md", path: "README.md" },
                eventId: "56565656-5656-4565-8565-565656565656",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T11:00:00.000Z",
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

    const result = await service.getProjectGraphGaps({ limit: 10 });

    expect(result.project).toBe("project-a");
  });
});
