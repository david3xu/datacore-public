import { readFileSync } from "node:fs";

import type { MarkdownGraphExtractionResult } from "./markdown-extractor.ts";
import { graphEdgeIdentity, sortGraphEdges } from "./extraction.ts";
import { normalizeGraphRelativePath, walkGraphFiles } from "./file-walker.ts";
import { documentNodeId } from "./identity.ts";
import { parseMarkdownTargets } from "./markdown-targets.ts";
import {
  extractTypeScriptGraph,
  type TypeScriptGraphExtractionResult,
} from "./typescript-extractor.ts";

interface BridgeGraphExtractionInput {
  readonly project: string;
}

export interface BridgeGraphProjectScanInput {
  readonly codeRoot: string;
  readonly markdownRoot: string;
  readonly project: string;
  readonly projectRoot: string;
}

export interface BridgeEdgeEventDraft {
  readonly content: string;
  readonly context: {
    readonly from_node_id: string;
    readonly from_node_kind: string;
    readonly metadata?: Record<string, unknown>;
    readonly relation: string;
    readonly to_node_id: string;
    readonly to_node_kind: string;
  };
  readonly project: string;
  readonly source: "extractor:markdown-docs";
  readonly type: "bridge_edge";
}

export interface BridgeGraphExtractionResult {
  readonly edges: readonly BridgeEdgeEventDraft[];
  readonly source: "extractor:markdown-docs";
}

interface NodePathInput {
  readonly context: {
    readonly node_id: string;
    readonly path: string;
  };
}

function nodePathsById<T extends NodePathInput>(nodes: readonly T[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const node of nodes) {
    map.set(node.context.node_id, node.context.path);
  }
  return map;
}

function createBridgeEdgeDraft(
  project: string,
  docPath: string,
  docNodeId: string,
  codePath: string,
  codeNodeId: string,
): BridgeEdgeEventDraft {
  return {
    content: `Register doc-to-code bridge edge from ${docPath} to ${codePath}.`,
    context: {
      from_node_id: docNodeId,
      from_node_kind: "doc",
      metadata: {
        bridge_kind: "markdown_code_reference",
      },
      relation: "references_code",
      to_node_id: codeNodeId,
      to_node_kind: "code",
    },
    project,
    source: "extractor:markdown-docs",
    type: "bridge_edge",
  };
}

export function extractBridgeGraphFromDrafts(
  input: BridgeGraphExtractionInput,
  markdown: MarkdownGraphExtractionResult,
  code: TypeScriptGraphExtractionResult,
): BridgeGraphExtractionResult {
  const docPaths = nodePathsById(markdown.nodes);
  const codePaths = nodePathsById(code.nodes);
  const pathToCodeNodeId = new Map<string, string>();
  for (const [nodeId, path] of codePaths) {
    pathToCodeNodeId.set(path, nodeId);
  }

  const edgeMap = new Map<string, BridgeEdgeEventDraft>();

  for (const edge of markdown.edges) {
    const fromDocPath = docPaths.get(edge.context.from_node_id);
    const targetDocPath = docPaths.get(edge.context.to_node_id);
    if (!fromDocPath || !targetDocPath) continue;
    if (!targetDocPath.endsWith(".ts") && !targetDocPath.endsWith(".tsx")) continue;
    const codeNodeId = pathToCodeNodeId.get(targetDocPath);
    if (!codeNodeId) continue;

    const bridge = createBridgeEdgeDraft(
      input.project,
      fromDocPath,
      edge.context.from_node_id,
      targetDocPath,
      codeNodeId,
    );
    edgeMap.set(graphEdgeIdentity(bridge), bridge);
  }

  return {
    edges: sortGraphEdges(edgeMap.values()),
    source: "extractor:markdown-docs",
  };
}

export function extractBridgeGraph(
  input: BridgeGraphProjectScanInput,
): BridgeGraphExtractionResult {
  const code = extractTypeScriptGraph({
    project: input.project,
    projectRoot: input.projectRoot,
    root: input.codeRoot,
  });
  const pathToCodeNodeId = new Map<string, string>();
  for (const node of code.nodes) {
    pathToCodeNodeId.set(node.context.path, node.context.node_id);
  }

  const edgeMap = new Map<string, BridgeEdgeEventDraft>();
  for (const absolutePath of walkGraphFiles(input.markdownRoot, [".md"])) {
    const relativePath = normalizeGraphRelativePath(input.projectRoot, absolutePath);
    const targets = parseMarkdownTargets(
      readFileSync(absolutePath, "utf8"),
      relativePath,
      [".ts", ".tsx"],
    );
    for (const targetPath of targets) {
      const codeNodeId = pathToCodeNodeId.get(targetPath);
      if (!codeNodeId) continue;
      const bridge = createBridgeEdgeDraft(
        input.project,
        relativePath,
        documentNodeId(relativePath),
        targetPath,
        codeNodeId,
      );
      edgeMap.set(graphEdgeIdentity(bridge), bridge);
    }
  }

  return {
    edges: sortGraphEdges(edgeMap.values()),
    source: "extractor:markdown-docs",
  };
}
