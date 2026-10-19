import { readFileSync } from "node:fs";
import { normalizeGraphRelativePath, walkGraphFiles } from "./file-walker.ts";

interface GraphExtractorInput {
  readonly project: string;
  readonly projectRoot: string;
  readonly root: string;
}

interface GraphEdgeIdentity {
  readonly context: {
    readonly from_node_id: string;
    readonly relation: string;
    readonly to_node_id: string;
  };
}

export function graphEdgeIdentity(edge: GraphEdgeIdentity): string {
  const { from_node_id, relation, to_node_id } = edge.context;
  return `${from_node_id}->${relation}->${to_node_id}`;
}

export function sortGraphEdges<TEdge extends GraphEdgeIdentity>(edges: Iterable<TEdge>): TEdge[] {
  return [...edges].sort((left, right) => {
    const leftKey = left.context.from_node_id + ":" + left.context.to_node_id;
    const rightKey = right.context.from_node_id + ":" + right.context.to_node_id;
    return leftKey.localeCompare(rightKey);
  });
}

interface GraphExtractionStrategy<
  TNode,
  TEdge extends GraphEdgeIdentity,
  TSource extends string,
> {
  readonly createEdge: (project: string, fromPath: string, toPath: string) => TEdge;
  readonly createNode: (project: string, relativePath: string) => TNode;
  readonly extensions: readonly string[];
  readonly parseTargets: (content: string, relativePath: string) => readonly string[];
  readonly source: TSource;
}

interface GraphExtractionResult<
  TNode,
  TEdge,
  TSource extends string,
> {
  readonly edges: readonly TEdge[];
  readonly nodes: readonly TNode[];
  readonly root: string;
  readonly source: TSource;
}

export function extractGraph<TNode, TEdge extends GraphEdgeIdentity, TSource extends string>(
  input: GraphExtractorInput,
  strategy: GraphExtractionStrategy<TNode, TEdge, TSource>,
): GraphExtractionResult<TNode, TEdge, TSource> {
  const fileContents: Record<string, string> = {};
  for (const absolutePath of walkGraphFiles(input.root, strategy.extensions)) {
    const relativePath = normalizeGraphRelativePath(input.projectRoot, absolutePath);
    fileContents[relativePath] = readFileSync(absolutePath, "utf8");
  }

  return extractGraphFromFiles(input, fileContents, strategy);
}

export function extractGraphFromFiles<
  TNode,
  TEdge extends GraphEdgeIdentity,
  TSource extends string,
>(
  input: GraphExtractorInput,
  fileContents: Readonly<Record<string, string>>,
  strategy: GraphExtractionStrategy<TNode, TEdge, TSource>,
): GraphExtractionResult<TNode, TEdge, TSource> {
  const relativePaths = Object.keys(fileContents).sort();
  const nodes = relativePaths.map((path) => strategy.createNode(input.project, path));
  const knownFiles = new Set(relativePaths);
  const edgeMap = new Map<string, TEdge>();

  for (const fromPath of relativePaths) {
    const targets = strategy.parseTargets(fileContents[fromPath] ?? "", fromPath);
    for (const toPath of targets) {
      if (!knownFiles.has(toPath)) continue;
      const edge = strategy.createEdge(input.project, fromPath, toPath);
      edgeMap.set(graphEdgeIdentity(edge), edge);
    }
  }

  return {
    edges: sortGraphEdges(edgeMap.values()),
    nodes,
    root: input.root,
    source: strategy.source,
  };
}
