import { afterEach, describe, expect, test } from "bun:test";
import { stubRuntimeFetch, type RuntimeFetchStub } from "./helpers/runtime-fetch.ts";

import {
  appendGraphEventIdempotentlyWithRuntime,
  appendGraphEventWithRuntime,
  createRuntimeGraphWriter,
  registerProjectGraphWithRuntime,
} from "../src/graph/runtime-mcp.ts";
import { writeGraphEventDraftsToRuntime } from "../src/graph/runtime-writeback.ts";

const runtimes: RuntimeFetchStub[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.restore();
});

function startRuntime(
  handler: (body: Record<string, unknown>, request: Request) => Promise<unknown> | unknown,
): string {
  const runtime = stubRuntimeFetch(async ({ request, body: rawBody }) => {
    const body = rawBody as Record<string, unknown>;
    const payload = await handler(body, request);
    return Response.json({
      id: body.id ?? 1,
      jsonrpc: "2.0",
      result: {
        content: [{ text: JSON.stringify(payload), type: "text" }],
        structuredContent: payload,
      },
    });
  });
  runtimes.push(runtime);
  return runtime.url;
}

function readParams(body: Record<string, unknown>): { name?: string; arguments?: Record<string, unknown> } {
  const params = body.params;
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    return {};
  }
  const args = (params as Record<string, unknown>).arguments;
  return {
    arguments: args && typeof args === "object" && !Array.isArray(args)
      ? args as Record<string, unknown>
      : undefined,
    name: typeof (params as Record<string, unknown>).name === "string"
      ? String((params as Record<string, unknown>).name)
      : undefined,
  };
}

describe("graph Runtime MCP helpers", () => {
  test("registers the project graph through the supported MCP write surface", async () => {
    const runtimeUrl = startRuntime((body, request) => {
      const params = readParams(body);
      expect(new URL(request.url).pathname).toBe("/mcp");
      expect(request.headers.get("authorization")).toBe("Bearer graph-token");
      expect(params.name).toBe("register_project_graph");
      expect(params.arguments).toEqual({
        content: "Register the operator-selected graph project.",
        context: { label: "Operator-selected graph" },
        project: "operator-selected-project",
        source: "human:claude-desktop",
      });

      return {
        event: {
          content: "Register the operator-selected graph project.",
          context: { label: "Operator-selected graph" },
          event_id: "123e4567-e89b-42d3-a456-426614174001",
          project: "operator-selected-project",
          source: "human:claude-desktop",
          timestamp: "2026-05-10T10:00:00.000Z",
          type: "project_register",
        },
        front_door_action: "register_project_graph",
      };
    });

    const result = await registerProjectGraphWithRuntime(
      {
        runtimeUrl,
        timeoutSeconds: 1,
        token: "graph-token",
      },
      {
        content: "Register the operator-selected graph project.",
        context: { label: "Operator-selected graph" },
        project: "operator-selected-project",
        source: "human:claude-desktop",
      },
    );

    expect(result).toEqual({
      event: {
        content: "Register the operator-selected graph project.",
        context: { label: "Operator-selected graph" },
        event_id: "123e4567-e89b-42d3-a456-426614174001",
        project: "operator-selected-project",
        source: "human:claude-desktop",
        timestamp: "2026-05-10T10:00:00.000Z",
        type: "project_register",
      },
    });
  });

  test("appends graph drafts idempotently through the supported MCP write surface", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const runtimeUrl = startRuntime((body, request) => {
      const params = readParams(body);
      const args = params.arguments ?? {};
      expect(new URL(request.url).pathname).toBe("/mcp");
      expect(request.headers.get("authorization")).toBe("Bearer graph-token");
      calls.push({
        name: params.name ?? "",
        args,
      });

      if (params.name === "append_graph_event") {
        return {
          event: {
            content: String(args.content),
            context: args.context,
            event_id: "123e4567-e89b-42d3-a456-426614174002",
            project: String(args.project),
            source: String(args.source),
            timestamp: "2026-05-10T10:05:00.000Z",
            type: String(args.type),
          },
          front_door_action: "append_graph_event",
        };
      }

      return {
        event: {
          content: String(args.content),
          context: {
            ...(args.context && typeof args.context === "object" && !Array.isArray(args.context)
              ? args.context as Record<string, unknown>
              : {}),
            graph_identity_key: "sha256:test-key",
          },
          event_id: "123e4567-e89b-42d3-a456-426614174003",
          project: String(args.project),
          source: String(args.source),
          timestamp: "2026-05-10T10:06:00.000Z",
          type: String(args.type),
        },
        front_door_action: "append_graph_event_idempotent",
        graph_identity_key: "sha256:test-key",
        inserted: true,
      };
    });

    const draft = {
      content: "Register README doc node.",
      context: {
        kind: "markdown_document",
        node_id: "doc:file:README.md",
        path: "README.md",
      },
      project: "operator-selected-project",
      source: "extractor:markdown-docs",
      type: "doc_node",
    } as const;

    const appendResult = await appendGraphEventWithRuntime(
      { runtimeUrl, timeoutSeconds: 1, token: "graph-token" },
      draft,
    );
    expect(appendResult.event.event_id).toBe("123e4567-e89b-42d3-a456-426614174002");

    const writer = createRuntimeGraphWriter({ runtimeUrl, timeoutSeconds: 1, token: "graph-token" });
    const writeback = await writeGraphEventDraftsToRuntime(writer, [draft]);
    const receipt = await appendGraphEventIdempotentlyWithRuntime(
      { runtimeUrl, timeoutSeconds: 1, token: "graph-token" },
      draft,
    );

    expect(writeback).toMatchObject({
      attempted: 1,
      inserted: 1,
      skipped: 0,
    });
    expect(receipt).toMatchObject({
      graph_identity_key: "sha256:test-key",
      inserted: true,
    });
    expect(calls.map((entry) => entry.name)).toEqual([
      "append_graph_event",
      "append_graph_event_idempotent",
      "append_graph_event_idempotent",
    ]);
    expect(calls[1]?.args).toEqual({
      content: "Register README doc node.",
      context: {
        kind: "markdown_document",
        node_id: "doc:file:README.md",
        path: "README.md",
      },
      project: "operator-selected-project",
      source: "extractor:markdown-docs",
      type: "doc_node",
    });
  });
});
