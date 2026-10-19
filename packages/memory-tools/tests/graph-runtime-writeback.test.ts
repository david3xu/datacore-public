import { describe, expect, test } from "bun:test";

import {
  collectExtractedGraphDrafts,
  writeExtractedGraphToRuntime,
  type GraphEventDraft,
  type GraphRuntimeWriter,
  type GraphWritebackReceipt,
} from "../src/graph/runtime-writeback.ts";
import { extractMarkdownGraphFromFiles } from "../src/graph/markdown-extractor.ts";
import { extractTypeScriptGraphFromFiles } from "../src/graph/typescript-extractor.ts";

class InMemoryGraphRuntimeWriter implements GraphRuntimeWriter {
  private readonly receipts = new Map<string, GraphWritebackReceipt>();
  private nextEventNumber = 1;

  async appendGraphEventIdempotently(input: GraphEventDraft): Promise<GraphWritebackReceipt> {
    const key = JSON.stringify(input);
    const existing = this.receipts.get(key);
    if (existing) {
      return {
        ...existing,
        inserted: false,
      };
    }

    const receipt: GraphWritebackReceipt = {
      event: {
        content: input.content,
        context: input.context,
        event_id: `graph-event-${this.nextEventNumber}`,
        project: input.project,
        source: input.source,
        timestamp: `2026-05-10T09:0${this.nextEventNumber}:00.000Z`,
        type: input.type,
      },
      graph_identity_key: `graph-key-${this.nextEventNumber}`,
      inserted: true,
    };

    this.nextEventNumber += 1;
    this.receipts.set(key, receipt);
    return receipt;
  }
}

describe("graph runtime writeback", () => {
  test("collects graph drafts in a deterministic node-first order", () => {
    const markdown = extractMarkdownGraphFromFiles(
      {
        project: "project-a",
        projectRoot: "/workspace/project-a",
        root: "/workspace/project-a/docs",
      },
      {
        "docs/README.md": "See [setup](./SETUP.md).",
        "docs/SETUP.md": "Back to [readme](./README.md).",
      },
    );
    const code = extractTypeScriptGraphFromFiles(
      {
        project: "project-a",
        projectRoot: "/workspace/project-a",
        root: "/workspace/project-a/src",
      },
      {
        "src/a.ts": 'import { b } from "./b";\n',
        "src/b.ts": "export const b = 1;\n",
      },
    );

    const drafts = collectExtractedGraphDrafts({ code, markdown });

    expect(drafts.map((draft) => draft.type)).toEqual([
      "doc_node",
      "doc_node",
      "code_node",
      "code_node",
      "doc_edge",
      "doc_edge",
      "code_edge",
    ]);
  });

  test("writes extracted graph drafts through an idempotent runtime writer", async () => {
    const writer = new InMemoryGraphRuntimeWriter();
    const markdown = extractMarkdownGraphFromFiles(
      {
        project: "project-a",
        projectRoot: "/workspace/project-a",
        root: "/workspace/project-a/docs",
      },
      {
        "docs/README.md": "See [setup](./SETUP.md).",
        "docs/SETUP.md": "Back to [readme](./README.md).",
      },
    );
    const code = extractTypeScriptGraphFromFiles(
      {
        project: "project-a",
        projectRoot: "/workspace/project-a",
        root: "/workspace/project-a/src",
      },
      {
        "src/a.ts": 'import { b } from "./b";\n',
        "src/b.ts": "export const b = 1;\n",
      },
    );

    const first = await writeExtractedGraphToRuntime(writer, { code, markdown });
    const second = await writeExtractedGraphToRuntime(writer, { code, markdown });

    expect(first.attempted).toBe(7);
    expect(first.inserted).toBe(7);
    expect(first.skipped).toBe(0);
    expect(first.by_type).toEqual({
      bridge_edge: { attempted: 0, inserted: 0, skipped: 0 },
      code_edge: { attempted: 1, inserted: 1, skipped: 0 },
      code_node: { attempted: 2, inserted: 2, skipped: 0 },
      doc_edge: { attempted: 2, inserted: 2, skipped: 0 },
      doc_node: { attempted: 2, inserted: 2, skipped: 0 },
    });

    expect(second.attempted).toBe(7);
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBe(7);
    expect(second.by_type).toEqual({
      bridge_edge: { attempted: 0, inserted: 0, skipped: 0 },
      code_edge: { attempted: 1, inserted: 0, skipped: 1 },
      code_node: { attempted: 2, inserted: 0, skipped: 2 },
      doc_edge: { attempted: 2, inserted: 0, skipped: 2 },
      doc_node: { attempted: 2, inserted: 0, skipped: 2 },
    });
    expect(second.receipts.map((receipt) => receipt.event.event_id)).toEqual(
      first.receipts.map((receipt) => receipt.event.event_id),
    );
  });
});
