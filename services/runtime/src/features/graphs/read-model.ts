// Project stored graph events into deterministic API snapshot items.
import { readOptionalString } from "@datacore/lifecycle-vocabulary";

export interface GraphSnapshotItem {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly event_id: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}

export function toApiEnvelope(event: {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly eventId: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}): GraphSnapshotItem {
  return {
    content: event.content,
    context: event.context,
    event_id: event.eventId,
    project: event.project,
    source: event.source,
    timestamp: event.timestamp,
    type: event.type,
  };
}

export function compareGraphSnapshotItems(left: GraphSnapshotItem, right: GraphSnapshotItem): number {
  const timestampComparison = left.timestamp.localeCompare(right.timestamp);
  if (timestampComparison !== 0) return timestampComparison;

  const eventIdComparison = left.event_id.localeCompare(right.event_id);
  return eventIdComparison !== 0 ? eventIdComparison : left.type.localeCompare(right.type);
}

export function coalesceLatestNodeEvents(items: readonly GraphSnapshotItem[]): GraphSnapshotItem[] {
  const latestByNodeId = new Map<string, GraphSnapshotItem>();
  const orderedNodeIds: string[] = [];
  const passthroughItems: GraphSnapshotItem[] = [];

  for (const item of items) {
    const nodeId = readNodeId(item);
    if (!nodeId) {
      passthroughItems.push(item);
      continue;
    }

    const existing = latestByNodeId.get(nodeId);
    if (!existing) {
      orderedNodeIds.push(nodeId);
      latestByNodeId.set(nodeId, item);
    } else if (compareGraphSnapshotItems(existing, item) <= 0) {
      latestByNodeId.set(nodeId, item);
    }
  }

  const latestItems: GraphSnapshotItem[] = [];
  for (const nodeId of orderedNodeIds) {
    const item = latestByNodeId.get(nodeId);
    if (item) latestItems.push(item);
  }
  return [...passthroughItems, ...latestItems];
}

export function readNodeId(event: GraphSnapshotItem): string | undefined {
  return readOptionalString(event.context?.node_id);
}

export function readEdgeEndpoint(
  event: GraphSnapshotItem,
  key: "from_node_id" | "to_node_id",
): string | undefined {
  return readOptionalString(event.context?.[key]);
}

export function resolveGraphProjectLabel(input: {
  readonly fallbackProject?: string;
  readonly items: readonly GraphSnapshotItem[];
  readonly sourceProjects: readonly string[];
}): string {
  const eventProject = input.items.find((item) => item.project.trim())?.project;
  if (eventProject) return eventProject;

  const sourceProject = input.sourceProjects.find((project) => project.trim());
  return sourceProject ?? input.fallbackProject ?? "*";
}
