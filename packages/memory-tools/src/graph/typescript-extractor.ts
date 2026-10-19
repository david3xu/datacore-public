import { extractGraph, extractGraphFromFiles } from "./extraction.ts";
import { resolveGraphTargetPath } from "./file-walker.ts";

const TYPESCRIPT_GRAPH_SOURCE = "extractor:typescript-imports";

export interface TypeScriptGraphExtractorInput {
  readonly project: string;
  readonly projectRoot: string;
  readonly root: string;
}

export interface GraphNodeEventDraft {
  readonly content: string;
  readonly context: {
    readonly kind: string;
    readonly label?: string;
    readonly metadata?: Record<string, unknown>;
    readonly node_id: string;
    readonly path: string;
  };
  readonly project: string;
  readonly source: typeof TYPESCRIPT_GRAPH_SOURCE;
  readonly type: "code_node";
}

export interface GraphEdgeEventDraft {
  readonly content: string;
  readonly context: {
    readonly from_node_id: string;
    readonly metadata?: Record<string, unknown>;
    readonly relation: string;
    readonly to_node_id: string;
  };
  readonly project: string;
  readonly source: typeof TYPESCRIPT_GRAPH_SOURCE;
  readonly type: "code_edge";
}

export interface TypeScriptGraphExtractionResult {
  readonly edges: readonly GraphEdgeEventDraft[];
  readonly nodes: readonly GraphNodeEventDraft[];
  readonly root: string;
  readonly source: typeof TYPESCRIPT_GRAPH_SOURCE;
}

function fileNodeId(relativePath: string): string {
  return `code:file:${relativePath}`;
}

function createNodeDraft(project: string, relativePath: string): GraphNodeEventDraft {
  return {
    content: `Register TypeScript file node for ${relativePath}.`,
    context: {
      kind: "typescript_file",
      label: relativePath,
      node_id: fileNodeId(relativePath),
      path: relativePath,
    },
    project,
    source: TYPESCRIPT_GRAPH_SOURCE,
    type: "code_node",
  };
}

function createEdgeDraft(
  project: string,
  fromPath: string,
  toPath: string,
): GraphEdgeEventDraft {
  return {
    content: `Register TypeScript import edge from ${fromPath} to ${toPath}.`,
    context: {
      from_node_id: fileNodeId(fromPath),
      metadata: {
        import_kind: "module",
      },
      relation: "imports",
      to_node_id: fileNodeId(toPath),
    },
    project,
    source: TYPESCRIPT_GRAPH_SOURCE,
    type: "code_edge",
  };
}

function parseRelativeImportTargets(
  fileContent: string,
  filePath: string,
): readonly string[] {
  const matches = [...fileContent.matchAll(/from\s+["'](\.[^"']*)["']/g)];
  const resolved = new Set<string>();

  for (const match of matches) {
    const specifier = match[1];
    if (!specifier) continue;

    const target = resolveGraphTargetPath(filePath, specifier);
    if (!target) continue;
    let candidate = target;
    if (!candidate.endsWith(".ts") && !candidate.endsWith(".tsx")) {
      candidate = `${candidate}.ts`;
    }
    resolved.add(candidate);
  }

  return [...resolved].sort();
}

const typeScriptGraphStrategy = {
  createEdge: createEdgeDraft,
  createNode: createNodeDraft,
  extensions: [".ts", ".tsx"],
  parseTargets: parseRelativeImportTargets,
  source: TYPESCRIPT_GRAPH_SOURCE,
} as const;

export function extractTypeScriptGraph(
  input: TypeScriptGraphExtractorInput,
): TypeScriptGraphExtractionResult {
  return extractGraph(input, typeScriptGraphStrategy);
}

export function extractTypeScriptGraphFromFiles(
  input: TypeScriptGraphExtractorInput,
  fileContents: Readonly<Record<string, string>>,
): TypeScriptGraphExtractionResult {
  return extractGraphFromFiles(input, fileContents, typeScriptGraphStrategy);
}
