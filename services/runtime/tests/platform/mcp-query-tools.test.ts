import { describe, expect, test } from "bun:test";

import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";

import { PermanentError } from "../../src/platform/errors/index.ts";
import { dispatchQueryToolCall } from "../../src/transport/mcp/query-tools.ts";
import type { McpHandlerDependencies } from "../../src/transport/mcp/tool-types.ts";

const helpers = {
  createToolResult: (payload: unknown): Record<string, unknown> => payload as Record<string, unknown>,
  readOptionalExtraContext: (): Record<string, unknown> | undefined => undefined,
  readOptionalInteger: (payload: Record<string, unknown>, key: string): number | undefined => {
    const value = payload[key];
    return typeof value === "number" ? value : undefined;
  },
  readOptionalString: (payload: Record<string, unknown>, key: string): string | undefined => {
    const value = payload[key];
    return typeof value === "string" ? value : undefined;
  },
  readRequiredString: (payload: Record<string, unknown>, key: string): string => {
    const value = payload[key];
    if (typeof value !== "string") {
      throw new Error(`Missing required string: ${key}`);
    }
    return value;
  },
};

describe("dispatchQueryToolCall graph tools", () => {
  test("dispatches get_project_graph_events with a typed graph event filter", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const dependencies = {
      graphsService: {
        async listGraphEvents(input: Record<string, unknown>) {
          calls.push(input);
          return { count: 0, events: [], front_door_action: "get_project_graph_events", project: "project-a" };
        },
      },
    } as unknown as McpHandlerDependencies;

    const result = await dispatchQueryToolCall(
      {
        arguments: {
          limit: 5,
          project: "project-a",
          type: "doc_node",
        },
        name: runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_EVENTS,
      },
      dependencies,
      {} as never,
      helpers,
    );

    expect(calls).toEqual([
      {
        limit: 5,
        project: "project-a",
        since: undefined,
        source: undefined,
        type: "doc_node",
        until: undefined,
      },
    ]);
    expect(result).toEqual({
      count: 0,
      events: [],
      front_door_action: "get_project_graph_events",
      project: "project-a",
    });
  });

  test("passes replay offset through to graph history tools", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const dependencies = {
      graphsService: {
        async getProjectGraphHistory(input: Record<string, unknown>) {
          calls.push(input);
          return {
            count: 0,
            events: [],
            front_door_action: "get_project_graph_history",
            has_more: false,
            history_limit: 2,
            next_offset: null,
            possibly_truncated: false,
            project: "project-a",
            replay_offset: 3,
          };
        },
      },
    } as unknown as McpHandlerDependencies;

    const result = await dispatchQueryToolCall(
      {
        arguments: {
          limit: 2,
          offset: 3,
          project: "project-a",
        },
        name: runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_HISTORY,
      },
      dependencies,
      {} as never,
      helpers,
    );

    expect(calls).toEqual([
      {
        limit: 2,
        offset: 3,
        project: "project-a",
        since: undefined,
        source: undefined,
        type: undefined,
        until: undefined,
      },
    ]);
    expect(result).toEqual({
      count: 0,
      events: [],
      front_door_action: "get_project_graph_history",
      has_more: false,
      history_limit: 2,
      next_offset: null,
      possibly_truncated: false,
      project: "project-a",
      replay_offset: 3,
    });
  });

  test("rejects non-graph type strings for graph history tools", async () => {
    const dependencies = {
      graphsService: {
        async getProjectGraphHistory() {
          throw new Error("getProjectGraphHistory should not be called when type is invalid");
        },
      },
    } as unknown as McpHandlerDependencies;

    try {
      await dispatchQueryToolCall(
        {
          arguments: {
            limit: 10,
            project: "project-a",
            type: "not_a_graph_event",
          },
          name: runtimeMcp.MCP_TOOL_GET_PROJECT_GRAPH_HISTORY,
        },
        dependencies,
        {} as never,
        helpers,
      );
      throw new Error("Expected dispatchQueryToolCall to reject invalid graph event types");
    } catch (error) {
      expect(error).toBeInstanceOf(PermanentError);
      expect(error).toMatchObject({
        detail: {
          key: "type",
          value: "not_a_graph_event",
        },
        message:
          'Expected "type" to be one of: project_register, doc_node, doc_edge, code_node, code_edge, bridge_edge.',
        status: 422,
      });
    }
  });
});
