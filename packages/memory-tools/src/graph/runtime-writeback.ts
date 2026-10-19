import type { BridgeEdgeEventDraft, BridgeGraphExtractionResult } from "./bridge-extractor.ts";
import type { DocEdgeEventDraft, DocNodeEventDraft, MarkdownGraphExtractionResult } from "./markdown-extractor.ts";
import type { GraphEdgeEventDraft, GraphNodeEventDraft, TypeScriptGraphExtractionResult } from "./typescript-extractor.ts";

export type GraphEventDraft =
  | BridgeEdgeEventDraft
  | DocEdgeEventDraft
  | DocNodeEventDraft
  | GraphEdgeEventDraft
  | GraphNodeEventDraft;

export interface GraphWritebackReceipt {
  readonly event: {
    readonly content: string;
    readonly context?: Record<string, unknown>;
    readonly event_id: string;
    readonly project: string;
    readonly source: string;
    readonly timestamp: string;
    readonly type: string;
  };
  readonly graph_identity_key: string;
  readonly inserted: boolean;
}

export interface GraphRuntimeWriter {
  appendGraphEventIdempotently(input: GraphEventDraft): Promise<GraphWritebackReceipt>;
}

export interface GraphWritebackResult {
  readonly attempted: number;
  readonly inserted: number;
  readonly receipts: readonly GraphWritebackReceipt[];
  readonly skipped: number;
  readonly by_type: Record<GraphEventDraft["type"], {
    attempted: number;
    inserted: number;
    skipped: number;
  }>;
}

export interface ExtractedGraphDraftBundle {
  readonly bridge?: BridgeGraphExtractionResult;
  readonly code?: TypeScriptGraphExtractionResult;
  readonly markdown?: MarkdownGraphExtractionResult;
}

const GRAPH_EVENT_TYPE_ORDER: readonly GraphEventDraft["type"][] = [
  "doc_node",
  "code_node",
  "doc_edge",
  "code_edge",
  "bridge_edge",
];

function emptyTypeCounts(): GraphWritebackResult["by_type"] {
  return {
    bridge_edge: { attempted: 0, inserted: 0, skipped: 0 },
    code_edge: { attempted: 0, inserted: 0, skipped: 0 },
    code_node: { attempted: 0, inserted: 0, skipped: 0 },
    doc_edge: { attempted: 0, inserted: 0, skipped: 0 },
    doc_node: { attempted: 0, inserted: 0, skipped: 0 },
  };
}

function draftIdentity(draft: GraphEventDraft): string {
  if ("node_id" in draft.context) {
    return `${draft.context.node_id}`;
  }

  return [
    draft.context.from_node_id,
    draft.context.relation,
    draft.context.to_node_id,
  ].join("->");
}

function compareGraphDrafts(left: GraphEventDraft, right: GraphEventDraft): number {
  const typeOrder = GRAPH_EVENT_TYPE_ORDER.indexOf(left.type) - GRAPH_EVENT_TYPE_ORDER.indexOf(right.type);
  if (typeOrder !== 0) {
    return typeOrder;
  }

  const sourceOrder = left.source.localeCompare(right.source);
  if (sourceOrder !== 0) {
    return sourceOrder;
  }

  return draftIdentity(left).localeCompare(draftIdentity(right));
}

function orderGraphEventDrafts(drafts: readonly GraphEventDraft[]): readonly GraphEventDraft[] {
  return [...drafts].sort(compareGraphDrafts);
}

export function collectExtractedGraphDrafts(input: ExtractedGraphDraftBundle): readonly GraphEventDraft[] {
  const drafts: GraphEventDraft[] = [];

  if (input.markdown) {
    drafts.push(...input.markdown.nodes, ...input.markdown.edges);
  }
  if (input.code) {
    drafts.push(...input.code.nodes, ...input.code.edges);
  }
  if (input.bridge) {
    drafts.push(...input.bridge.edges);
  }

  return orderGraphEventDrafts(drafts);
}

async function writeOrderedGraphEventDraftsToRuntime(
  writer: GraphRuntimeWriter,
  orderedDrafts: readonly GraphEventDraft[],
): Promise<GraphWritebackResult> {
  const receipts: GraphWritebackReceipt[] = [];
  const byType = emptyTypeCounts();

  let inserted = 0;
  let skipped = 0;

  for (const draft of orderedDrafts) {
    const receipt = await writer.appendGraphEventIdempotently(draft);
    receipts.push(receipt);

    const bucket = byType[draft.type];
    bucket.attempted += 1;
    if (receipt.inserted) {
      inserted += 1;
      bucket.inserted += 1;
    } else {
      skipped += 1;
      bucket.skipped += 1;
    }
  }

  return {
    attempted: orderedDrafts.length,
    by_type: byType,
    inserted,
    receipts,
    skipped,
  };
}

export async function writeGraphEventDraftsToRuntime(
  writer: GraphRuntimeWriter,
  drafts: readonly GraphEventDraft[],
): Promise<GraphWritebackResult> {
  return await writeOrderedGraphEventDraftsToRuntime(writer, orderGraphEventDrafts(drafts));
}

export async function writeExtractedGraphToRuntime(
  writer: GraphRuntimeWriter,
  drafts: ExtractedGraphDraftBundle,
): Promise<GraphWritebackResult> {
  return await writeOrderedGraphEventDraftsToRuntime(writer, collectExtractedGraphDrafts(drafts));
}
