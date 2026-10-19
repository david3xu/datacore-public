import { describe, expect, test } from "bun:test";

import { extractMarkdownGraphFromFiles } from "../src/graph/markdown-extractor.ts";

describe("Markdown graph extractor", () => {
  test("derives stable document nodes and markdown link edges", () => {
    const result = extractMarkdownGraphFromFiles(
      {
        project: "project-a",
        projectRoot: "/workspace/project-a",
        root: "/workspace/project-a/docs",
      },
      {
        "docs/README.md": "See [setup](./SETUP.md) and [guide](./guide/intro.md).",
        "docs/SETUP.md": "Back to [readme](./README.md).",
        "docs/guide/intro.md": "See [setup](../SETUP.md).",
      },
    );

    expect(result.source).toBe("extractor:markdown-docs");
    expect(result.nodes).toEqual([
      {
        content: "Register markdown document node for docs/README.md.",
        context: {
          kind: "markdown_document",
          label: "docs/README.md",
          node_id: "doc:file:docs/README.md",
          path: "docs/README.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
      {
        content: "Register markdown document node for docs/SETUP.md.",
        context: {
          kind: "markdown_document",
          label: "docs/SETUP.md",
          node_id: "doc:file:docs/SETUP.md",
          path: "docs/SETUP.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
      {
        content: "Register markdown document node for docs/guide/intro.md.",
        context: {
          kind: "markdown_document",
          label: "docs/guide/intro.md",
          node_id: "doc:file:docs/guide/intro.md",
          path: "docs/guide/intro.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_node",
      },
    ]);

    expect(result.edges).toEqual([
      {
        content: "Register markdown document edge from docs/guide/intro.md to docs/SETUP.md.",
        context: {
          from_node_id: "doc:file:docs/guide/intro.md",
          metadata: {
            link_kind: "markdown_link",
          },
          relation: "links_to",
          to_node_id: "doc:file:docs/SETUP.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_edge",
      },
      {
        content: "Register markdown document edge from docs/README.md to docs/guide/intro.md.",
        context: {
          from_node_id: "doc:file:docs/README.md",
          metadata: {
            link_kind: "markdown_link",
          },
          relation: "links_to",
          to_node_id: "doc:file:docs/guide/intro.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_edge",
      },
      {
        content: "Register markdown document edge from docs/README.md to docs/SETUP.md.",
        context: {
          from_node_id: "doc:file:docs/README.md",
          metadata: {
            link_kind: "markdown_link",
          },
          relation: "links_to",
          to_node_id: "doc:file:docs/SETUP.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_edge",
      },
      {
        content: "Register markdown document edge from docs/SETUP.md to docs/README.md.",
        context: {
          from_node_id: "doc:file:docs/SETUP.md",
          metadata: {
            link_kind: "markdown_link",
          },
          relation: "links_to",
          to_node_id: "doc:file:docs/README.md",
        },
        project: "project-a",
        source: "extractor:markdown-docs",
        type: "doc_edge",
      },
    ]);
  });

  test("is idempotent for repeated extraction of the same input", () => {
    const input = {
      project: "project-a",
      projectRoot: "/workspace/project-a",
      root: "/workspace/project-a/docs",
    } as const;
    const files = {
      "docs/README.md": "See [setup](./SETUP.md).",
      "docs/SETUP.md": "Back to [readme](./README.md).",
    } as const;

    const first = extractMarkdownGraphFromFiles(input, files);
    const second = extractMarkdownGraphFromFiles(input, files);

    expect(second).toEqual(first);
  });
});
