import { describe, expect, test } from "bun:test";

import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";

import { dispatchTaskToolCall } from "../../src/transport/mcp/task-tools.ts";
import type { McpHandlerDependencies } from "../../src/transport/mcp/tool-types.ts";

const helpers = {
  createToolResult: (payload: unknown): Record<string, unknown> => payload as Record<string, unknown>,
  readObject: (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Expected object input");
    }
    return value as Record<string, unknown>;
  },
  readOptionalContext: (payload: Record<string, unknown>): Record<string, unknown> | undefined => {
    const value = payload.context;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return undefined;
    }
    return value as Record<string, unknown>;
  },
  readOptionalInteger: (payload: Record<string, unknown>, key: string): number | undefined => {
    const value = payload[key];
    return typeof value === "number" ? value : undefined;
  },
  readOptionalString: (payload: Record<string, unknown>, key: string): string | undefined => {
    const value = payload[key];
    return typeof value === "string" ? value : undefined;
  },
  readOptionalStringArray: (payload: Record<string, unknown>, key: string): readonly string[] | undefined => {
    const value = payload[key];
    return Array.isArray(value) ? value as string[] : undefined;
  },
  readOptionalWorkerStateFilter: () => undefined,
  readRequiredString: (payload: Record<string, unknown>, key: string): string => {
    const value = payload[key];
    if (typeof value !== "string") {
      throw new Error(`Missing required string: ${key}`);
    }
    return value;
  },
};

describe("dispatchTaskToolCall task tools", () => {
  test("dispatches register_project_graph through GraphsService", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const identities: unknown[] = [];
    const identity = {
      authenticatedAgentId: "human:claude-desktop",
      effectiveAgentId: "human:claude-desktop",
      legacyShared: false,
      scopes: ["events:write"],
    };
    const dependencies = {
      graphsService: {
        async registerProject(input: Record<string, unknown>, callIdentity: unknown) {
          calls.push(input);
          identities.push(callIdentity);
          return { event: { type: "project_register" }, front_door_action: "register_project_graph" };
        },
      },
    } as unknown as McpHandlerDependencies;

    const result = await dispatchTaskToolCall(
      {
        arguments: {
          content: "Register project graph.",
          context: { label: "Graph project" },
          project: "project-a",
          source: "human:claude-desktop",
        },
        name: runtimeMcp.MCP_TOOL_REGISTER_PROJECT_GRAPH,
      },
      dependencies,
      identity as never,
      helpers,
    );

    expect(calls).toEqual([
      {
        content: "Register project graph.",
        context: { label: "Graph project" },
        project: "project-a",
        source: "human:claude-desktop",
      },
    ]);
    expect(result).toEqual({
      event: { type: "project_register" },
      front_door_action: "register_project_graph",
    });
    expect(identities).toEqual([identity]);
  });

  test("dispatches append_graph_event_idempotent through GraphsService", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const identities: unknown[] = [];
    const identity = {
      authenticatedAgentId: "extractor:markdown-docs",
      effectiveAgentId: "extractor:markdown-docs",
      legacyShared: false,
      scopes: ["events:write"],
    };
    const dependencies = {
      graphsService: {
        async appendGraphEventIdempotently(input: Record<string, unknown>, callIdentity: unknown) {
          calls.push(input);
          identities.push(callIdentity);
          return {
            event: { type: "doc_node" },
            front_door_action: "append_graph_event_idempotent",
            graph_identity_key: "sha256:test-key",
            inserted: true,
          };
        },
      },
    } as unknown as McpHandlerDependencies;

    const result = await dispatchTaskToolCall(
      {
        arguments: {
          content: "Register README doc node.",
          context: {
            kind: "markdown_document",
            node_id: "doc:file:README.md",
            path: "README.md",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
        name: runtimeMcp.MCP_TOOL_APPEND_GRAPH_EVENT_IDEMPOTENT,
      },
      dependencies,
      identity as never,
      helpers,
    );

    expect(calls).toEqual([
      {
        content: "Register README doc node.",
        context: {
          kind: "markdown_document",
          node_id: "doc:file:README.md",
          path: "README.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
    ]);
    expect(result).toEqual({
      event: { type: "doc_node" },
      front_door_action: "append_graph_event_idempotent",
      graph_identity_key: "sha256:test-key",
      inserted: true,
    });
    expect(identities).toEqual([identity]);
  });

  test("maps update_task lifecycle context fields from top-level MCP arguments", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const identities: unknown[] = [];
    const identity = {
      authenticatedAgentId: "claude-code-root",
      effectiveAgentId: "claude-code-root",
      legacyShared: false,
      scopes: ["tasks:write"],
    };
    const dependencies = {
      tasksService: {
        async updateTask(input: Record<string, unknown>, callIdentity: unknown) {
          calls.push(input);
          identities.push(callIdentity);
          return {
            content: input.content,
            context: input.context,
            eventId: "evt-review-close",
            project: input.project,
            source: input.source,
            taskId: input.taskId,
            timestamp: "2026-05-09T21:00:00.000Z",
            type: "task_complete",
          };
        },
      },
    } as unknown as McpHandlerDependencies;

    const result = await dispatchTaskToolCall(
      {
        arguments: {
          content: "Review task approved and closed.",
          context: { reviewer_note: "approved by monitor" },
          evidence: ["monitor_decision: evt-monitor"],
          metadata: { lesson_event_id: "evt-lesson" },
          phase: "review",
          project: "project-a",
          required_evidence: ["monitor_decision"],
          review_for: "implementation-task",
          review_verdict: "approved",
          source: "claude-code-root",
          status: "completed",
          task_id: "review-task",
        },
        name: runtimeMcp.MCP_TOOL_UPDATE_TASK,
      },
      dependencies,
      identity as never,
      helpers,
    );

    expect(calls).toEqual([
      {
        assignedTo: undefined,
        content: "Review task approved and closed.",
        context: {
          evidence: ["monitor_decision: evt-monitor"],
          metadata: { lesson_event_id: "evt-lesson" },
          required_evidence: ["monitor_decision"],
          review_for: "implementation-task",
          review_verdict: "approved",
          reviewer_note: "approved by monitor",
        },
        phase: "review",
        project: "project-a",
        source: "claude-code-root",
        status: "completed",
        taskId: "review-task",
        taskType: undefined,
      },
    ]);
    expect(result).toEqual({
      content: "Review task approved and closed.",
      context: {
        evidence: ["monitor_decision: evt-monitor"],
        metadata: { lesson_event_id: "evt-lesson" },
        required_evidence: ["monitor_decision"],
        review_for: "implementation-task",
        review_verdict: "approved",
        reviewer_note: "approved by monitor",
      },
      event_id: "evt-review-close",
      project: "project-a",
      source: "claude-code-root",
      timestamp: "2026-05-09T21:00:00.000Z",
      type: "task_complete",
    });
    expect(identities).toEqual([identity]);
  });
});
