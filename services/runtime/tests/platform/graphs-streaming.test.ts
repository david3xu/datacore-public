import { describe, expect, test } from "bun:test";

import { createProjectGraphStreamResponse } from "../../src/features/graphs/streaming.ts";

describe("graph streaming", () => {
  test("streams replay-handoff graph batches over SSE without reusing MCP keepalive semantics", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const controller = new AbortController();
    const response = createProjectGraphStreamResponse(
      new Request("http://localhost/api/v1/graph/stream", { signal: controller.signal }),
      {
        async getProjectGraphHistory(input: Record<string, unknown>) {
          calls.push(input);
          if ((input.offset ?? 0) === 0) {
            return {
              events: [
                {
                  content: "Register README doc node.",
                  context: { node_id: "doc:file:README.md", path: "README.md" },
                  event_id: "11111111-1111-4111-8111-111111111111",
                  project: "project-a",
                  source: "extractor:markdown-docs",
                  timestamp: "2026-05-10T12:00:00.000Z",
                  type: "doc_node",
                },
                {
                  content: "Register graph service code node.",
                  context: { node_id: "code:file:src/graph.ts", path: "src/graph.ts" },
                  event_id: "22222222-2222-4222-8222-222222222222",
                  project: "project-a",
                  source: "extractor:typescript-imports",
                  timestamp: "2026-05-10T12:00:10.000Z",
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
            };
          }

          return {
            events: [
              {
                content: "Register doc-to-code bridge.",
                context: {
                  from_node_id: "doc:file:README.md",
                  from_node_kind: "doc",
                  relation: "references_code",
                  to_node_id: "code:file:src/graph.ts",
                  to_node_kind: "code",
                },
                event_id: "33333333-3333-4333-8333-333333333333",
                project: "project-a",
                source: "extractor:markdown-docs",
                timestamp: "2026-05-10T12:00:20.000Z",
                type: "bridge_edge",
              },
            ],
            front_door_action: "get_project_graph_history",
            has_more: false,
            history_limit: 2,
            next_offset: 3,
            possibly_truncated: false,
            project: "project-a",
            replay_offset: 2,
          };
        },
      } as never,
      {
        limit: 2,
        offset: 0,
        project: "project-a",
      },
      {
        keepaliveMs: 5000,
        pollIntervalMs: 5000,
      },
    );

    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const reader = response.body?.getReader();
    expect(reader).toBeDefined();

    let text = "";
    while (reader) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += new TextDecoder().decode(chunk.value);
      if (text.includes('"replay_offset":2')) {
        controller.abort();
      }
      if (controller.signal.aborted && text.includes('"replay_offset":2')) {
        break;
      }
    }

    expect(text).toContain(": connected");
    expect(text).toContain("event: graph_stream_open");
    expect(text.match(/event: graph_batch/g)?.length).toBe(2);
    expect(text).toContain('"replay_offset":0');
    expect(text).toContain('"replay_offset":2');
    expect(calls).toEqual([
      { limit: 2, offset: 0, project: "project-a" },
      { limit: 2, offset: 2, project: "project-a" },
    ]);
  });
});
