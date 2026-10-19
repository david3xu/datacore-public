import { describe, expect, test } from "bun:test";

import { extractBridgeGraphFromDrafts } from "../src/graph/bridge-extractor.ts";
import type { MarkdownGraphExtractionResult } from "../src/graph/markdown-extractor.ts";
import type { TypeScriptGraphExtractionResult } from "../src/graph/typescript-extractor.ts";

describe("Bridge graph extractor", () => {
  test("derives deterministic bridge edges from explicit markdown references to code files", () => {
    const markdown: MarkdownGraphExtractionResult = {
      edges: [
        {
          content: "Register markdown document edge from docs/guide.md to services/runtime/src/features/graphs/service.ts.",
          context: {
            from_node_id: "doc:file:docs/guide.md",
            metadata: {
              link_kind: "markdown_link",
            },
            relation: "links_to",
            to_node_id: "doc:file:services/runtime/src/features/graphs/service.ts",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "doc_edge",
        },
      ],
      nodes: [
        {
          content: "Register markdown document node for docs/guide.md.",
          context: {
            kind: "markdown_document",
            label: "docs/guide.md",
            node_id: "doc:file:docs/guide.md",
            path: "docs/guide.md",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
        {
          content: "Register markdown document node for services/runtime/src/features/graphs/service.ts.",
          context: {
            kind: "markdown_document",
            label: "services/runtime/src/features/graphs/service.ts",
            node_id: "doc:file:services/runtime/src/features/graphs/service.ts",
            path: "services/runtime/src/features/graphs/service.ts",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
      ],
      root: "/workspace/project-a/docs",
      source: "extractor:markdown-docs",
    };

    const code: TypeScriptGraphExtractionResult = {
      edges: [],
      nodes: [
        {
          content: "Register TypeScript file node for services/runtime/src/features/graphs/service.ts.",
          context: {
            kind: "typescript_file",
            label: "services/runtime/src/features/graphs/service.ts",
            node_id: "code:file:services/runtime/src/features/graphs/service.ts",
            path: "services/runtime/src/features/graphs/service.ts",
          },
          project: "project-a",
          source: "extractor:typescript-imports",
          type: "code_node",
        },
      ],
      root: "/workspace/project-a",
      source: "extractor:typescript-imports",
    };

    const result = extractBridgeGraphFromDrafts(
      { project: "project-a" },
      markdown,
      code,
    );

    expect(result).toEqual({
      edges: [
        {
          content: "Register doc-to-code bridge edge from docs/guide.md to services/runtime/src/features/graphs/service.ts.",
          context: {
            from_node_id: "doc:file:docs/guide.md",
            from_node_kind: "doc",
            metadata: {
              bridge_kind: "markdown_code_reference",
            },
            relation: "references_code",
            to_node_id: "code:file:services/runtime/src/features/graphs/service.ts",
            to_node_kind: "code",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "bridge_edge",
        },
      ],
      source: "extractor:markdown-docs",
    });
  });

  test("is idempotent for repeated extraction of the same drafts", () => {
    const markdown: MarkdownGraphExtractionResult = {
      edges: [
        {
          content: "Register markdown document edge from docs/guide.md to services/runtime/src/features/graphs/service.ts.",
          context: {
            from_node_id: "doc:file:docs/guide.md",
            metadata: {
              link_kind: "markdown_link",
            },
            relation: "links_to",
            to_node_id: "doc:file:services/runtime/src/features/graphs/service.ts",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "doc_edge",
        },
      ],
      nodes: [
        {
          content: "Register markdown document node for docs/guide.md.",
          context: {
            kind: "markdown_document",
            label: "docs/guide.md",
            node_id: "doc:file:docs/guide.md",
            path: "docs/guide.md",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
        {
          content: "Register markdown document node for services/runtime/src/features/graphs/service.ts.",
          context: {
            kind: "markdown_document",
            label: "services/runtime/src/features/graphs/service.ts",
            node_id: "doc:file:services/runtime/src/features/graphs/service.ts",
            path: "services/runtime/src/features/graphs/service.ts",
          },
          project: "project-a",
          source: "extractor:markdown-docs",
          type: "doc_node",
        },
      ],
      root: "/workspace/project-a/docs",
      source: "extractor:markdown-docs",
    };

    const code: TypeScriptGraphExtractionResult = {
      edges: [],
      nodes: [
        {
          content: "Register TypeScript file node for services/runtime/src/features/graphs/service.ts.",
          context: {
            kind: "typescript_file",
            label: "services/runtime/src/features/graphs/service.ts",
            node_id: "code:file:services/runtime/src/features/graphs/service.ts",
            path: "services/runtime/src/features/graphs/service.ts",
          },
          project: "project-a",
          source: "extractor:typescript-imports",
          type: "code_node",
        },
      ],
      root: "/workspace/project-a",
      source: "extractor:typescript-imports",
    };

    const first = extractBridgeGraphFromDrafts({ project: "project-a" }, markdown, code);
    const second = extractBridgeGraphFromDrafts({ project: "project-a" }, markdown, code);

    expect(second).toEqual(first);
  });
});
