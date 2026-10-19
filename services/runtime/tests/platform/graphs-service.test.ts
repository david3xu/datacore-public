import { describe, expect, test } from "bun:test";

import { ConfigurationError } from "../../src/platform/errors/index.ts";
import { GraphsService } from "../../src/features/graphs/service.ts";
import type { AuthenticatedRequestIdentity } from "../../src/platform/identity/index.ts";

describe("GraphsService", () => {
  test("registers a project envelope event through Runtime event append semantics", async () => {
    const appendCalls: Array<Record<string, unknown>> = [];
    const service = new GraphsService({
      async appendEvent(payload: Record<string, unknown>) {
        appendCalls.push(payload);
        return {
          content: String(payload.content),
          context: payload.context as Record<string, unknown> | undefined,
          eventId: "event-project-register-1",
          project: String(payload.project ?? "project-a"),
          source: String(payload.source),
          timestamp: "2026-05-10T08:55:00.000Z",
          type: "project_register",
        };
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while registering a project");
      },
      async listEvents() {
        throw new Error("listEvents should not be called while registering a project");
      },
    });

    const result = await service.registerProject({
      content: "Register the project envelope for graph foundation.",
      context: {
        project_label: "Project A",
        summary: "Graph foundation first slice",
      },
      project: "project-a",
      source: "human:claude-desktop",
    });

    expect(appendCalls).toEqual([
      {
        content: "Register the project envelope for graph foundation.",
        context: {
          project_label: "Project A",
          summary: "Graph foundation first slice",
        },
        project: "project-a",
        source: "human:claude-desktop",
        type: "project_register",
      },
    ]);

    expect(result).toEqual({
      event: {
        content: "Register the project envelope for graph foundation.",
        context: {
          project_label: "Project A",
          summary: "Graph foundation first slice",
        },
        event_id: "event-project-register-1",
        project: "project-a",
        source: "human:claude-desktop",
        timestamp: "2026-05-10T08:55:00.000Z",
        type: "project_register",
      },
      front_door_action: "register_project_graph",
    });
  });

  test("lists project graph events filtered to project_register", async () => {
    const listCalls: Array<Record<string, unknown>> = [];
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading project graph events");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading project graph events");
      },
      async listEvents(input: Record<string, unknown>) {
        listCalls.push(input);
        return {
          count: 1,
          project: "project-a",
          results: [
            {
              content: "Register the project envelope for graph foundation.",
              context: {
                project_label: "Project A",
              },
              eventId: "event-project-register-1",
              project: "project-a",
              source: "human:claude-desktop",
              timestamp: "2026-05-10T08:55:00.000Z",
              type: "project_register",
            },
          ],
        };
      },
    });

    const result = await service.listGraphEvents({
      limit: 5,
      project: "project-a",
      source: "human:claude-desktop",
      type: "project_register",
    });

    expect(listCalls).toEqual([
      {
        limit: 5,
        project: "project-a",
        since: undefined,
        source: "human:claude-desktop",
        type: "project_register",
        until: undefined,
      },
    ]);

    expect(result).toEqual({
      count: 1,
      events: [
        {
          content: "Register the project envelope for graph foundation.",
          context: {
            project_label: "Project A",
          },
          event_id: "event-project-register-1",
          project: "project-a",
          source: "human:claude-desktop",
          timestamp: "2026-05-10T08:55:00.000Z",
          type: "project_register",
        },
      ],
      front_door_action: "get_project_graph_events",
      project: "project-a",
    });
  });

  test("rejects invalid list limits before reading graph events", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while validating graph list limits");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while validating graph list limits");
      },
      async listEvents() {
        throw new Error("listEvents should not be called when graph list limits are invalid");
      },
    });

    try {
      await service.listGraphEvents({
        limit: 0,
        project: "project-a",
      });
      throw new Error("Expected invalid graph list limit to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          parameter: "limit",
          value: 0,
        },
        message: '"limit" must be an integer between 1 and 100.',
        status: 422,
      });
    }
  });

  test("rejects invalid graph event families on list reads", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while validating graph read types");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while validating graph read types");
      },
      async listEvents() {
        throw new Error("listEvents should not be called when graph read types are invalid");
      },
    });

    try {
      await service.listGraphEvents({
        project: "project-a",
        type: "not_a_graph_event" as never,
      });
      throw new Error("Expected invalid graph read type to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          allowed_values: ["project_register", "doc_node", "doc_edge", "code_node", "code_edge", "bridge_edge"],
          parameter: "type",
          value: "not_a_graph_event",
        },
        message: '"type" must be one of: project_register, doc_node, doc_edge, code_node, code_edge, bridge_edge.',
        status: 422,
      });
    }
  });

  test("lists non-envelope graph events without forcing them back to project_register", async () => {
    const listCalls: Array<Record<string, unknown>> = [];
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading non-envelope graph events");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading non-envelope graph events");
      },
      async listEvents(input: Record<string, unknown>) {
        listCalls.push(input);
        return {
          count: 1,
          project: "project-a",
          results: [
            {
              content: "Register a document node for README.",
              context: {
                kind: "markdown_document",
                node_id: "doc:file:README.md",
                path: "README.md",
              },
              eventId: "11111111-1111-4111-8111-111111111111",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T09:00:00.000Z",
              type: "doc_node",
            },
          ],
        };
      },
    });

    const result = await service.listGraphEvents({
      project: "project-a",
      since: "2026-05-10T04:00:00-05:00",
      type: "doc_node",
      until: "2026-05-10T04:30:00-05:00",
    });

    expect(listCalls).toEqual([
      {
        limit: undefined,
        project: "project-a",
        since: "2026-05-10T09:00:00.000Z",
        source: undefined,
        type: "doc_node",
        until: "2026-05-10T09:30:00.000Z",
      },
    ]);

    expect(result).toEqual({
      count: 1,
      events: [
        {
          content: "Register a document node for README.",
          context: {
            kind: "markdown_document",
            node_id: "doc:file:README.md",
            path: "README.md",
          },
          event_id: "11111111-1111-4111-8111-111111111111",
          project: "project-a",
          source: "extractor:markdown-docs",
          timestamp: "2026-05-10T09:00:00.000Z",
          type: "doc_node",
        },
      ],
      front_door_action: "get_project_graph_events",
      project: "project-a",
    });
  });

  test("resolves graph event list project from materialized events when source project labels are wildcarded", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph event lists");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph event lists");
      },
      async listEvents() {
        return {
          count: 1,
          project: "*",
          results: [
            {
              content: "Register a document node for README.",
              context: {
                kind: "markdown_document",
                node_id: "doc:file:README.md",
                path: "README.md",
              },
              eventId: "12121212-1212-4121-8121-121212121212",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T09:00:00.000Z",
              type: "doc_node",
            },
          ],
        };
      },
    });

    const result = await service.listGraphEvents({ type: "doc_node" });

    expect(result.project).toBe("project-a");
  });

  test("sorts graph event list responses deterministically by timestamp and event id", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph event lists");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph event lists");
      },
      async listEvents() {
        return {
          count: 3,
          project: "project-a",
          results: [
            {
              content: "Later document node.",
              context: { node_id: "doc:file:LATER.md", path: "LATER.md" },
              eventId: "33333333-3333-4333-8333-333333333333",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T09:03:00.000Z",
              type: "doc_node",
            },
            {
              content: "Earlier document node with later event id.",
              context: { node_id: "doc:file:README.md", path: "README.md" },
              eventId: "22222222-2222-4222-8222-222222222222",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T09:01:00.000Z",
              type: "doc_node",
            },
            {
              content: "Earlier document node with earlier event id.",
              context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
              eventId: "11111111-1111-4111-8111-111111111111",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T09:01:00.000Z",
              type: "doc_node",
            },
          ],
        };
      },
    });

    const result = await service.listGraphEvents({
      project: "project-a",
      type: "doc_node",
    });

    expect(result.events).toEqual([
      expect.objectContaining({ event_id: "11111111-1111-4111-8111-111111111111", timestamp: "2026-05-10T09:01:00.000Z" }),
      expect.objectContaining({ event_id: "22222222-2222-4222-8222-222222222222", timestamp: "2026-05-10T09:01:00.000Z" }),
      expect.objectContaining({ event_id: "33333333-3333-4333-8333-333333333333", timestamp: "2026-05-10T09:03:00.000Z" }),
    ]);
  });

  test("returns project graph history with explicit replay metadata", async () => {
    const listCalls: Array<Record<string, unknown>> = [];
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph history");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading graph history");
      },
      async listEvents(input: Record<string, unknown>) {
        listCalls.push(input);
        return {
          count: 3,
          project: "project-a",
          results: [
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
          ],
        };
      },
    });

    const result = await service.getProjectGraphHistory({
      limit: 2,
      project: "project-a",
      since: "2026-05-10T11:00:00.000Z",
      type: "code_node",
    });

    expect(listCalls).toEqual([
      {
        limit: 3,
        offset: 0,
        order: "asc",
        project: "project-a",
        since: "2026-05-10T11:00:00.000Z",
        source: undefined,
        type: "code_node",
        until: undefined,
      },
    ]);

    expect(result).toEqual({
      count: 2,
      events: [
        {
          content: "Register project envelope.",
          context: { project_label: "Project A" },
          event_id: "event-project-register-1",
          project: "project-a",
          source: "human:claude-desktop",
          timestamp: "2026-05-10T11:20:00.000Z",
          type: "project_register",
        },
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
      front_door_action: "get_project_graph_history",
      has_more: true,
      history_limit: 2,
      next_offset: 2,
      possibly_truncated: true,
      project: "project-a",
      replay_offset: 0,
    });
  });

  test("rejects graph read windows where since is after until", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while validating graph read windows");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while validating graph read windows");
      },
      async listEvents() {
        throw new Error("listEvents should not be called when graph read windows are invalid");
      },
    });

    try {
      await service.getProjectGraphHistory({
        project: "project-a",
        since: "2026-05-10T11:30:00.000Z",
        until: "2026-05-10T11:00:00.000Z",
      });
      throw new Error("Expected invalid graph read window to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          since: "2026-05-10T11:30:00.000Z",
          until: "2026-05-10T11:00:00.000Z",
        },
        message: '"since" must be less than or equal to "until".',
        status: 422,
      });
    }
  });

  test("rejects invalid graph event families on history reads", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while validating graph history types");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while validating graph history types");
      },
      async listEvents() {
        throw new Error("listEvents should not be called when graph history types are invalid");
      },
    });

    try {
      await service.getProjectGraphHistory({
        project: "project-a",
        type: "not_a_graph_event" as never,
      });
      throw new Error("Expected invalid graph history type to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          allowed_values: ["project_register", "doc_node", "doc_edge", "code_node", "code_edge", "bridge_edge"],
          parameter: "type",
          value: "not_a_graph_event",
        },
        message: '"type" must be one of: project_register, doc_node, doc_edge, code_node, code_edge, bridge_edge.',
        status: 422,
      });
    }
  });

  test("normalizes neighborhood node ids before matching graph nodes and edges", async () => {
    const listCalls: Array<Record<string, unknown>> = [];
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading a graph neighborhood");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while reading a graph neighborhood");
      },
      async listEvents(input: Record<string, unknown>) {
        listCalls.push(input);
        switch (input.type) {
          case "doc_node":
            return {
              count: 1,
              project: "project-a",
              results: [
                {
                  content: "README document node.",
                  context: {
                    kind: "markdown_document",
                    node_id: "doc:file:README.md",
                    path: "README.md",
                  },
                  eventId: "11111111-1111-4111-8111-111111111111",
                  project: "project-a",
                  source: "extractor:markdown-docs",
                  timestamp: "2026-05-10T09:00:00.000Z",
                  type: "doc_node",
                },
              ],
            };
          case "code_node":
          case "doc_edge":
          case "code_edge":
          case "bridge_edge":
            return {
              count: 0,
              project: "project-a",
              results: [],
            };
          default:
            throw new Error(`Unexpected graph type: ${String(input.type)}`);
        }
      },
    });

    const result = await service.getProjectGraphNeighborhood({
      nodeId: "  doc:file:README.md  ",
      project: "project-a",
    });

    expect(listCalls).toHaveLength(5);
    expect(result).toEqual({
      adjacent_edges: [],
      center: {
        content: "README document node.",
        context: {
          kind: "markdown_document",
          node_id: "doc:file:README.md",
          path: "README.md",
        },
        event_id: "11111111-1111-4111-8111-111111111111",
        project: "project-a",
        source: "extractor:markdown-docs",
        timestamp: "2026-05-10T09:00:00.000Z",
        type: "doc_node",
      },
      counts: {
        adjacent_edges: 0,
        neighbor_nodes: 0,
      },
      front_door_action: "get_project_graph_neighborhood",
      neighbor_nodes: [],
      neighborhood_limit: 100,
      node_id: "doc:file:README.md",
      project: "project-a",
    });
  });

  test("rejects empty neighborhood node ids", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while validating neighborhood node ids");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while validating neighborhood node ids");
      },
      async listEvents() {
        throw new Error("listEvents should not be called when neighborhood node ids are invalid");
      },
    });

    try {
      await service.getProjectGraphNeighborhood({
        nodeId: "   ",
        project: "project-a",
      });
      throw new Error("Expected empty neighborhood node id to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          parameter: "node_id",
          value: "   ",
        },
        message: '"node_id" must be a non-empty string.',
        status: 422,
      });
    }
  });

  test("rejects invalid neighborhood limits before reading graph neighborhoods", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while validating graph neighborhood limits");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while validating graph neighborhood limits");
      },
      async listEvents() {
        throw new Error("listEvents should not be called when graph neighborhood limits are invalid");
      },
    });

    try {
      await service.getProjectGraphNeighborhood({
        limit: 101,
        nodeId: "doc:file:README.md",
        project: "project-a",
      });
      throw new Error("Expected invalid graph neighborhood limit to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          parameter: "limit",
          value: 101,
        },
        message: '"limit" must be an integer between 1 and 100.',
        status: 422,
      });
    }
  });

  test("appends non-envelope graph events through the bounded graph service", async () => {
    const appendCalls: Array<Record<string, unknown>> = [];
    const service = new GraphsService({
      async appendEvent(payload: Record<string, unknown>) {
        appendCalls.push(payload);
        return {
          content: String(payload.content),
          context: payload.context as Record<string, unknown> | undefined,
          eventId: "event-doc-node-1",
          project: String(payload.project ?? "project-a"),
          source: String(payload.source),
          timestamp: "2026-05-10T09:05:00.000Z",
          type: String(payload.type),
        };
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while appending a non-idempotent graph event");
      },
      async listEvents() {
        throw new Error("listEvents should not be called while appending a graph event");
      },
    });

    const result = await service.appendGraphEvent({
      content: "Register a document node for README.",
      context: {
        kind: "markdown_document",
        node_id: "doc:README.md",
        path: "README.md",
      },
      project: "project-a",
      source: "extractor:markdown-docs",
      type: "doc_node",
    });

    expect(appendCalls).toEqual([
      {
        content: "Register a document node for README.",
        context: {
          kind: "markdown_document",
          node_id: "doc:README.md",
          path: "README.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
    ]);

    expect(result).toEqual({
      event: {
        content: "Register a document node for README.",
        context: {
          kind: "markdown_document",
          node_id: "doc:README.md",
          path: "README.md",
        },
        event_id: "event-doc-node-1",
        project: "project-a",
        source: "extractor:markdown-docs",
        timestamp: "2026-05-10T09:05:00.000Z",
        type: "doc_node",
      },
      front_door_action: "append_graph_event",
    });
  });

  test("passes authenticated identity through graph append dependencies", async () => {
    const identity: AuthenticatedRequestIdentity = {
      authenticatedAgentId: "extractor:markdown-docs",
      effectiveAgentId: "extractor:markdown-docs",
      legacyShared: false,
      scopes: ["events:write"],
    };
    const appendCalls: Array<{
      readonly identity?: AuthenticatedRequestIdentity;
      readonly payload: Record<string, unknown>;
    }> = [];
    const service = new GraphsService({
      async appendEvent(
        payload: Record<string, unknown>,
        callIdentity?: AuthenticatedRequestIdentity,
      ) {
        appendCalls.push({ identity: callIdentity, payload });
        return {
          content: String(payload.content),
          context: payload.context as Record<string, unknown> | undefined,
          eventId: "event-doc-node-authenticated",
          project: String(payload.project ?? "project-a"),
          source: String(payload.source),
          timestamp: "2026-05-10T09:05:00.000Z",
          type: String(payload.type),
        };
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called while appending a non-idempotent graph event");
      },
      async listEvents() {
        throw new Error("listEvents should not be called while appending a graph event");
      },
    });

    await service.appendGraphEvent(
      {
        content: "Register a document node for README.",
        context: {
          kind: "markdown_document",
          node_id: "doc:README.md",
          path: "README.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
      identity,
    );

    expect(appendCalls).toEqual([
      {
        identity,
        payload: {
          content: "Register a document node for README.",
          context: {
            kind: "markdown_document",
            node_id: "doc:README.md",
            path: "README.md",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
      },
    ]);
  });

  test("rejects project_register through non-envelope append paths", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called when graph append type is invalid");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called when graph append type is invalid");
      },
      async listEvents() {
        throw new Error("listEvents should not be called while validating graph append type");
      },
    });

    try {
      await service.appendGraphEvent({
        content: "Register project envelope through the wrong path.",
        context: {},
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "project_register" as never,
      });
      throw new Error("Expected appendGraphEvent to reject project_register");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          allowed_values: ["doc_node", "doc_edge", "code_node", "code_edge", "bridge_edge"],
          parameter: "type",
          value: "project_register",
        },
        message: '"type" must be one of: doc_node, doc_edge, code_node, code_edge, bridge_edge.',
        status: 422,
      });
    }
  });

  test("appends graph events idempotently with a deterministic identity key", async () => {
    const calls: Array<{ payload: Record<string, unknown>; eventId: string }> = [];
    const seen = new Set<string>();
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while appending an idempotent graph event");
      },
      async appendEventIdempotent(payload: Record<string, unknown>, eventId: string) {
        calls.push({ payload, eventId });
        const inserted = !seen.has(eventId);
        seen.add(eventId);
        return {
          event: {
            content: String(payload.content),
            context: payload.context as Record<string, unknown> | undefined,
            eventId,
            project: String(payload.project),
            source: String(payload.source),
            timestamp: "2026-05-10T09:15:00.000Z",
            type: String(payload.type),
          },
          inserted,
        };
      },
      async listEvents() {
        throw new Error("listEvents should not be called while appending an idempotent graph event");
      },
    });

    const input = {
      content: "Register a document node for README.",
      context: {
        kind: "markdown_document",
        node_id: "doc:file:README.md",
        path: "README.md",
      },
      project: "project-a",
      source: "extractor:markdown-docs",
      type: "doc_node",
    } as const;

    const first = await service.appendGraphEventIdempotently(input);
    const second = await service.appendGraphEventIdempotently(input);

    expect(calls).toHaveLength(2);
    expect(calls[0]?.eventId).toBe(calls[1]?.eventId);
    expect(calls[0]?.payload.context).toMatchObject({
      graph_identity_key: first.graph_identity_key,
      kind: "markdown_document",
      node_id: "doc:file:README.md",
      path: "README.md",
    });

    expect(first).toMatchObject({
      front_door_action: "append_graph_event_idempotent",
      inserted: true,
    });
    expect(second).toMatchObject({
      front_door_action: "append_graph_event_idempotent",
      graph_identity_key: first.graph_identity_key,
      inserted: false,
    });
    expect(second.event).toEqual(first.event);
  });

  test("passes authenticated identity through idempotent graph append dependencies", async () => {
    const identity: AuthenticatedRequestIdentity = {
      authenticatedAgentId: "extractor:markdown-docs",
      effectiveAgentId: "extractor:markdown-docs",
      legacyShared: false,
      scopes: ["events:write"],
    };
    const calls: Array<{
      readonly eventId: string;
      readonly identity?: AuthenticatedRequestIdentity;
      readonly payload: Record<string, unknown>;
    }> = [];
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while appending an idempotent graph event");
      },
      async appendEventIdempotent(
        payload: Record<string, unknown>,
        eventId: string,
        callIdentity?: AuthenticatedRequestIdentity,
      ) {
        calls.push({ eventId, identity: callIdentity, payload });
        return {
          event: {
            content: String(payload.content),
            context: payload.context as Record<string, unknown> | undefined,
            eventId,
            project: String(payload.project),
            source: String(payload.source),
            timestamp: "2026-05-10T09:15:00.000Z",
            type: String(payload.type),
          },
          inserted: true,
        };
      },
      async listEvents() {
        throw new Error("listEvents should not be called while appending an idempotent graph event");
      },
    });

    await service.appendGraphEventIdempotently(
      {
        content: "Register a document node for README.",
        context: {
          kind: "markdown_document",
          node_id: "doc:file:README.md",
          path: "README.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
      identity,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.identity).toEqual(identity);
    expect(calls[0]?.payload).toMatchObject({
      content: "Register a document node for README.",
      context: {
        kind: "markdown_document",
        node_id: "doc:file:README.md",
        path: "README.md",
      },
      project: "project-a",
      source: "extractor:markdown-docs",
      type: "doc_node",
    });
    expect(calls[0]?.payload.context).toHaveProperty("graph_identity_key");
  });

  test("rejects project_register through idempotent non-envelope append paths", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while validating idempotent graph append type");
      },
      async appendEventIdempotent() {
        throw new Error("appendEventIdempotent should not be called when idempotent graph append type is invalid");
      },
      async listEvents() {
        throw new Error("listEvents should not be called while validating idempotent graph append type");
      },
    });

    try {
      await service.appendGraphEventIdempotently({
        content: "Register project envelope through the wrong path.",
        context: {},
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "project_register" as never,
      });
      throw new Error("Expected appendGraphEventIdempotently to reject project_register");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          allowed_values: ["doc_node", "doc_edge", "code_node", "code_edge", "bridge_edge"],
          parameter: "type",
          value: "project_register",
        },
        message: '"type" must be one of: doc_node, doc_edge, code_node, code_edge, bridge_edge.',
        status: 422,
      });
    }
  });
});
