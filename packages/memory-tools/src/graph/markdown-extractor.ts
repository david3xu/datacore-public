import { extractGraph, extractGraphFromFiles } from "./extraction.ts";
import { documentNodeId } from "./identity.ts";
import { parseMarkdownTargets } from "./markdown-targets.ts";

const MARKDOWN_GRAPH_SOURCE = "extractor:markdown-docs";

export interface MarkdownGraphExtractorInput {
  readonly project: string;
  readonly projectRoot: string;
  readonly root: string;
}

export interface DocNodeEventDraft {
  readonly content: string;
  readonly context: {
    readonly kind: string;
    readonly label?: string;
    readonly metadata?: Record<string, unknown>;
    readonly node_id: string;
    readonly path: string;
  };
  readonly project: string;
  readonly source: typeof MARKDOWN_GRAPH_SOURCE;
  readonly type: "doc_node";
}

export interface DocEdgeEventDraft {
  readonly content: string;
  readonly context: {
    readonly from_node_id: string;
    readonly metadata?: Record<string, unknown>;
    readonly relation: string;
    readonly to_node_id: string;
  };
  readonly project: string;
  readonly source: typeof MARKDOWN_GRAPH_SOURCE;
  readonly type: "doc_edge";
}

export interface MarkdownGraphExtractionResult {
  readonly edges: readonly DocEdgeEventDraft[];
  readonly nodes: readonly DocNodeEventDraft[];
  readonly root: string;
  readonly source: typeof MARKDOWN_GRAPH_SOURCE;
}

function createNodeDraft(project: string, relativePath: string): DocNodeEventDraft {
  return {
    content: `Register markdown document node for ${relativePath}.`,
    context: {
      kind: "markdown_document",
      label: relativePath,
      node_id: documentNodeId(relativePath),
      path: relativePath,
    },
    project,
    source: MARKDOWN_GRAPH_SOURCE,
    type: "doc_node",
  };
}

function createEdgeDraft(
  project: string,
  fromPath: string,
  toPath: string,
): DocEdgeEventDraft {
  return {
    content: `Register markdown document edge from ${fromPath} to ${toPath}.`,
    context: {
      from_node_id: documentNodeId(fromPath),
      metadata: {
        link_kind: "markdown_link",
      },
      relation: "links_to",
      to_node_id: documentNodeId(toPath),
    },
    project,
    source: MARKDOWN_GRAPH_SOURCE,
    type: "doc_edge",
  };
}

const markdownGraphStrategy = {
  createEdge: createEdgeDraft,
  createNode: createNodeDraft,
  extensions: [".md"],
  parseTargets: (content: string, path: string) => parseMarkdownTargets(content, path, [".md"]),
  source: MARKDOWN_GRAPH_SOURCE,
} as const;

export function extractMarkdownGraph(
  input: MarkdownGraphExtractorInput,
): MarkdownGraphExtractionResult {
  return extractGraph(input, markdownGraphStrategy);
}

export function extractMarkdownGraphFromFiles(
  input: MarkdownGraphExtractorInput,
  fileContents: Readonly<Record<string, string>>,
): MarkdownGraphExtractionResult {
  return extractGraphFromFiles(input, fileContents, markdownGraphStrategy);
}
