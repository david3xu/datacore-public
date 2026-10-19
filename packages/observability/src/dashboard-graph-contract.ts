import { arrayOrEmpty } from "@datacore/workspace-tooling/json";
import { isJsonObject } from "@datacore/runtime-contracts/json";

export interface GraphDashboardEvent {
  readonly content?: string;
  readonly context?: Record<string, unknown>;
  readonly event_id?: string;
  readonly project?: string;
  readonly source?: string;
  readonly timestamp?: string;
  readonly type?: string;
}

export interface GraphDashboardSnapshot {
  readonly counts?: Record<string, number>;
  readonly project?: string;
  readonly project_register?: readonly GraphDashboardEvent[];
  readonly doc_nodes?: readonly GraphDashboardEvent[];
  readonly doc_edges?: readonly GraphDashboardEvent[];
  readonly code_nodes?: readonly GraphDashboardEvent[];
  readonly code_edges?: readonly GraphDashboardEvent[];
  readonly bridge_edges?: readonly GraphDashboardEvent[];
  readonly possibly_truncated?: boolean;
  readonly snapshot_event_limit_per_family?: number;
  readonly snapshot_generated_at?: string;
}

export interface GraphDashboardHistory {
  readonly events: readonly GraphDashboardEvent[];
  readonly front_door_action?: string;
  readonly has_more?: boolean;
  readonly history_limit?: number;
  readonly next_offset?: number | null;
  readonly possibly_truncated?: boolean;
  readonly project?: string;
  readonly replay_offset?: number;
}

export interface GraphDashboardGaps {
  readonly counts?: {
    readonly unbridged_code_nodes?: number;
    readonly unbridged_doc_nodes?: number;
  };
  readonly unbridged_code_nodes?: readonly GraphDashboardEvent[];
  readonly unbridged_doc_nodes?: readonly GraphDashboardEvent[];
}

export interface GraphDashboardNeighborhood {
  readonly adjacent_edges?: readonly GraphDashboardEvent[];
  readonly center?: GraphDashboardEvent | null;
  readonly counts?: {
    readonly adjacent_edges?: number;
    readonly neighbor_nodes?: number;
  };
  readonly neighbor_nodes?: readonly GraphDashboardEvent[];
  readonly neighborhood_limit?: number;
  readonly node_id?: string;
  readonly project?: string;
}

export interface GraphDashboardMetrics {
  readonly coverage_gap_count: number;
  readonly history_event_count: number;
  readonly history_source_count: number;
  readonly history_type_count: number;
  readonly visible_event_count: number;
}

export interface GraphDashboardData {
  readonly graph: {
    readonly gaps: GraphDashboardGaps;
    readonly history: GraphDashboardHistory;
    readonly metrics: GraphDashboardMetrics;
    readonly neighborhood: GraphDashboardNeighborhood | null;
    readonly seed_node_id: string | null;
    readonly snapshot: GraphDashboardSnapshot;
  };
}

function asObject<T extends object>(value: unknown, label: string): T {
  if (!isJsonObject(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as T;
}

function readNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function uniqueCount(values: readonly (string | undefined)[]): number {
  return new Set(values.filter((value): value is string => typeof value === "string" && value.trim().length > 0)).size;
}

export function buildGraphDashboardData(input: {
  readonly gaps: unknown;
  readonly history: unknown;
  readonly neighborhood: unknown;
  readonly seedNodeId: string | null;
  readonly snapshot: unknown;
}): GraphDashboardData {
  const snapshot = asObject<GraphDashboardSnapshot>(input.snapshot, "graph snapshot");
  const history = asObject<GraphDashboardHistory>(input.history, "graph history");
  const gaps = asObject<GraphDashboardGaps>(input.gaps, "graph gaps");
  const neighborhood = input.neighborhood === null
    ? null
    : asObject<GraphDashboardNeighborhood>(input.neighborhood, "graph neighborhood");

  const historyEvents = arrayOrEmpty(history.events) as readonly GraphDashboardEvent[];
  const snapshotCounts = isJsonObject(snapshot.counts)
    ? snapshot.counts
    : {};
  const visibleEventCount = Object.values(snapshotCounts).reduce((sum, value) => sum + readNumber(value), 0);
  const metrics: GraphDashboardMetrics = {
    coverage_gap_count: readNumber(gaps.counts?.unbridged_code_nodes) + readNumber(gaps.counts?.unbridged_doc_nodes),
    history_event_count: historyEvents.length,
    history_source_count: uniqueCount(historyEvents.map((event) => event.source)),
    history_type_count: uniqueCount(historyEvents.map((event) => event.type)),
    visible_event_count: visibleEventCount,
  };

  return {
    graph: {
      gaps,
      history: {
        ...history,
        events: historyEvents,
      },
      metrics,
      neighborhood,
      seed_node_id: input.seedNodeId,
      snapshot,
    },
  };
}
