import { createHash } from "node:crypto";

import { v5 as uuidv5 } from "uuid";
import { stableJson } from "@datacore/runtime-contracts/json";

import { LIMIT_MAX } from "../../platform/contracts/bounds.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import { GRAPH_EVENT_TYPES, type GraphEventType } from "../../platform/events/types.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import { normalizeBoundedInteger, normalizeQueryTimestamp } from "../shared/query.js";
import {
  coalesceLatestNodeEvents,
  compareGraphSnapshotItems,
  readEdgeEndpoint,
  readNodeId,
  resolveGraphProjectLabel,
  toApiEnvelope,
  type GraphSnapshotItem,
} from "./read-model.js";

const GRAPH_EVENT_IDENTITY_NAMESPACE = "0f443095-7c59-4db1-98a3-a5509c2c630d";
const APPENDABLE_GRAPH_EVENT_TYPES = GRAPH_EVENT_TYPES.filter(
  (type): type is Exclude<GraphEventType, "project_register"> => type !== "project_register",
);

interface RegisterProjectInput {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly project?: string;
  readonly source: string;
}

interface GraphEventAppendInput {
  readonly content: string;
  readonly context: Record<string, unknown>;
  readonly project?: string;
  readonly source: string;
  readonly type: string;
}

interface ListGraphEventsInput {
  readonly limit?: number;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly type?: string;
  readonly until?: string;
}

interface GraphHistoryInput {
  readonly limit?: number;
  readonly offset?: number;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly type?: string;
  readonly until?: string;
}

interface GraphGapsInput {
  readonly limit?: number;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly until?: string;
}

interface GraphNeighborhoodInput {
  readonly limit?: number;
  readonly nodeId: string;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly until?: string;
}

interface GraphsServiceDeps {
  readonly appendEvent: (
    payload: Record<string, unknown>,
    identity?: AuthenticatedRequestIdentity,
  ) => Promise<{
    readonly content: string;
    readonly context?: Record<string, unknown>;
    readonly eventId: string;
    readonly project: string;
    readonly source: string;
    readonly timestamp: string;
    readonly type: string;
  }>;
  readonly appendEventIdempotent?: (
    payload: Record<string, unknown>,
    eventId: string,
    identity?: AuthenticatedRequestIdentity,
  ) => Promise<{
    readonly event: {
      readonly content: string;
      readonly context?: Record<string, unknown>;
      readonly eventId: string;
      readonly project: string;
      readonly source: string;
      readonly timestamp: string;
      readonly type: string;
    };
    readonly inserted: boolean;
  }>;
  readonly listEvents: (input: {
    readonly limit?: number;
    readonly offset?: number;
    readonly order?: "asc" | "desc";
    readonly project?: string;
    readonly since?: string;
    readonly source?: string;
    readonly type?: string;
    readonly until?: string;
  }) => Promise<{
    readonly count: number;
    readonly project: string;
    readonly results: readonly {
      readonly content: string;
      readonly context?: Record<string, unknown>;
      readonly eventId: string;
      readonly project: string;
      readonly source: string;
      readonly timestamp: string;
      readonly type: string;
    }[];
  }>;
}

function normalizeOptionalGraphLimit(limit: number | undefined): number | undefined {
  if (limit === undefined) {
    return undefined;
  }
  return normalizeBoundedInteger(limit, {
    defaultValue: LIMIT_MAX,
    maxValue: LIMIT_MAX,
    parameter: "limit",
  });
}

function normalizeGraphLimit(limit: number | undefined): number {
  return normalizeOptionalGraphLimit(limit) ?? LIMIT_MAX;
}

function normalizeGraphOffset(offset: number | undefined): number {
  if (offset === undefined) {
    return 0;
  }

  if (!Number.isInteger(offset) || offset < 0) {
    throw new ConfigurationError(
      '"offset" must be an integer greater than or equal to 0.',
      422,
      {
        parameter: "offset",
        value: offset,
      },
    );
  }

  return offset;
}

function normalizeGraphNodeId(value: string): string {
  const normalizedValue = value.trim();
  if (!normalizedValue) {
    throw new ConfigurationError('"node_id" must be a non-empty string.', 422, {
      parameter: "node_id",
      value,
    });
  }

  return normalizedValue;
}

function normalizeGraphTimeWindow(input: {
  readonly since?: string;
  readonly until?: string;
}): {
  readonly since?: string;
  readonly until?: string;
} {
  const since = normalizeQueryTimestamp(input.since, "since");
  const until = normalizeQueryTimestamp(input.until, "until");

  if (since && until && Date.parse(since) > Date.parse(until)) {
    throw new ConfigurationError('"since" must be less than or equal to "until".', 422, {
      since,
      until,
    });
  }

  return {
    since,
    until,
  };
}

function assertGraphReadEventType(value: string): asserts value is GraphEventType {
  if (!GRAPH_EVENT_TYPES.includes(value as GraphEventType)) {
    throw new ConfigurationError(
      `"type" must be one of: ${GRAPH_EVENT_TYPES.join(", ")}.`,
      422,
      {
        allowed_values: Array.from(GRAPH_EVENT_TYPES),
        parameter: "type",
        value,
      },
    );
  }
}

function assertAppendableGraphEventType(
  value: string,
): asserts value is Exclude<GraphEventType, "project_register"> {
  if (!APPENDABLE_GRAPH_EVENT_TYPES.includes(value as Exclude<GraphEventType, "project_register">)) {
    throw new ConfigurationError(
      `"type" must be one of: ${APPENDABLE_GRAPH_EVENT_TYPES.join(", ")}.`,
      422,
      {
        allowed_values: Array.from(APPENDABLE_GRAPH_EVENT_TYPES),
        parameter: "type",
        value,
      },
    );
  }
}

function buildGraphIdentityKey(input: {
  readonly content: string;
  readonly context: Record<string, unknown>;
  readonly project: string;
  readonly source: string;
  readonly type: string;
}): string {
  return `sha256:${createHash("sha256")
    .update(stableJson(input))
    .digest("hex")}`;
}

export class GraphsService {
  constructor(private readonly deps: GraphsServiceDeps) {}

  async registerProject(
    input: RegisterProjectInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const event = await this.deps.appendEvent(
      {
        content: input.content,
        context: input.context,
        project: input.project,
        source: input.source,
        type: "project_register",
      },
      identity,
    );

    return {
      event: toApiEnvelope(event),
      front_door_action: "register_project_graph",
    };
  }

  async appendGraphEvent(
    input: GraphEventAppendInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    assertAppendableGraphEventType(input.type);

    const event = await this.deps.appendEvent(
      {
        content: input.content,
        context: input.context,
        project: input.project,
        source: input.source,
        type: input.type,
      },
      identity,
    );

    return {
      event: toApiEnvelope(event),
      front_door_action: "append_graph_event",
    };
  }

  async appendGraphEventIdempotently(
    input: GraphEventAppendInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    if (!this.deps.appendEventIdempotent) {
      throw new Error("Graph idempotent append is not configured.");
    }
    if (!input.project) {
      throw new Error("Graph idempotent append requires an explicit project.");
    }
    assertAppendableGraphEventType(input.type);

    const graphIdentityKey = buildGraphIdentityKey({
      content: input.content,
      context: input.context,
      project: input.project,
      source: input.source,
      type: input.type,
    });
    const context = {
      ...input.context,
      graph_identity_key: graphIdentityKey,
    };
    const result = await this.deps.appendEventIdempotent(
      {
        content: input.content,
        context,
        project: input.project,
        source: input.source,
        type: input.type,
      },
      uuidv5(graphIdentityKey, GRAPH_EVENT_IDENTITY_NAMESPACE),
      identity,
    );

    return {
      event: toApiEnvelope(result.event),
      front_door_action: "append_graph_event_idempotent",
      graph_identity_key: graphIdentityKey,
      inserted: result.inserted,
    };
  }

  async listGraphEvents(input: ListGraphEventsInput): Promise<Record<string, unknown>> {
    const limit = normalizeOptionalGraphLimit(input.limit);
    const timeWindow = normalizeGraphTimeWindow(input);
    if (input.type) {
      assertGraphReadEventType(input.type);
    }
    const result = await this.deps.listEvents({
      limit,
      project: input.project,
      since: timeWindow.since,
      source: input.source,
      type: input.type,
      until: timeWindow.until,
    });

    const events = result.results.map(toApiEnvelope).sort(compareGraphSnapshotItems);

    return {
      count: result.count,
      events,
      front_door_action: "get_project_graph_events",
      project: resolveGraphProjectLabel({
        fallbackProject: input.project,
        items: events,
        sourceProjects: [result.project],
      }),
    };
  }

  async getProjectGraphHistory(input: GraphHistoryInput): Promise<Record<string, unknown>> {
    const limit = normalizeGraphLimit(input.limit);
    const offset = normalizeGraphOffset(input.offset);
    const timeWindow = normalizeGraphTimeWindow(input);
    if (input.type) {
      assertGraphReadEventType(input.type);
    }

    const fetchLimit = limit < LIMIT_MAX ? limit + 1 : limit;
    const result = await this.deps.listEvents({
      limit: fetchLimit,
      offset,
      order: "asc",
      project: input.project,
      since: timeWindow.since,
      source: input.source,
      type: input.type,
      until: timeWindow.until,
    });
    const sortedResults = result.results.map(toApiEnvelope).sort(compareGraphSnapshotItems);
    const hasMore = fetchLimit > limit
      ? sortedResults.length > limit
      : sortedResults.length === limit;
    const events = hasMore ? sortedResults.slice(0, limit) : sortedResults;

    return {
      count: events.length,
      events,
      front_door_action: "get_project_graph_history",
      has_more: hasMore,
      history_limit: limit,
      next_offset: hasMore ? offset + events.length : null,
      possibly_truncated: hasMore,
      project: resolveGraphProjectLabel({
        fallbackProject: input.project,
        items: events,
        sourceProjects: [result.project],
      }),
      replay_offset: offset,
    };
  }

  async getProjectGraphGaps(input: GraphGapsInput): Promise<Record<string, unknown>> {
    const limit = normalizeGraphLimit(input.limit);
    const timeWindow = normalizeGraphTimeWindow(input);
    const [docNodeResult, codeNodeResult, bridgeEdgeResult] = await Promise.all([
      this.deps.listEvents({
        limit: LIMIT_MAX,
        project: input.project,
        since: timeWindow.since,
        source: input.source,
        type: "doc_node",
        until: timeWindow.until,
      }),
      this.deps.listEvents({
        limit: LIMIT_MAX,
        project: input.project,
        since: timeWindow.since,
        source: input.source,
        type: "code_node",
        until: timeWindow.until,
      }),
      this.deps.listEvents({
        limit: LIMIT_MAX,
        project: input.project,
        since: timeWindow.since,
        source: input.source,
        type: "bridge_edge",
        until: timeWindow.until,
      }),
    ]);

    const docNodes = coalesceLatestNodeEvents(docNodeResult.results.map(toApiEnvelope));
    const codeNodes = coalesceLatestNodeEvents(codeNodeResult.results.map(toApiEnvelope));
    const bridgeEdges = bridgeEdgeResult.results.map(toApiEnvelope);

    const bridgedDocNodeIds = new Set(
      bridgeEdges
        .map((event) => readEdgeEndpoint(event, "from_node_id"))
        .filter((value): value is string => value !== undefined),
    );
    const bridgedCodeNodeIds = new Set(
      bridgeEdges
        .map((event) => readEdgeEndpoint(event, "to_node_id"))
        .filter((value): value is string => value !== undefined),
    );

    const allUnbridgedDocNodes = docNodes
      .filter((event) => {
        const nodeId = readNodeId(event);
        return nodeId !== undefined && !bridgedDocNodeIds.has(nodeId);
      })
      .sort(compareGraphSnapshotItems);
    const allUnbridgedCodeNodes = codeNodes
      .filter((event) => {
        const nodeId = readNodeId(event);
        return nodeId !== undefined && !bridgedCodeNodeIds.has(nodeId);
      })
      .sort(compareGraphSnapshotItems);
    const unbridgedDocNodes = allUnbridgedDocNodes.slice(0, limit);
    const unbridgedCodeNodes = allUnbridgedCodeNodes.slice(0, limit);

    return {
      counts: {
        unbridged_code_nodes: allUnbridgedCodeNodes.length,
        unbridged_doc_nodes: allUnbridgedDocNodes.length,
      },
      front_door_action: "get_project_graph_gaps",
      gap_limit: limit,
      project: resolveGraphProjectLabel({
        fallbackProject: input.project,
        items: [...unbridgedDocNodes, ...unbridgedCodeNodes, ...bridgeEdges],
        sourceProjects: [docNodeResult.project, codeNodeResult.project, bridgeEdgeResult.project],
      }),
      unbridged_code_nodes: unbridgedCodeNodes,
      unbridged_doc_nodes: unbridgedDocNodes,
    };
  }

  async getProjectGraphNeighborhood(input: GraphNeighborhoodInput): Promise<Record<string, unknown>> {
    const limit = normalizeGraphLimit(input.limit);
    const nodeId = normalizeGraphNodeId(input.nodeId);
    const timeWindow = normalizeGraphTimeWindow(input);
    const [docNodeResult, codeNodeResult, docEdgeResult, codeEdgeResult, bridgeEdgeResult] = await Promise.all([
      this.deps.listEvents({
        limit: LIMIT_MAX,
        project: input.project,
        since: timeWindow.since,
        source: input.source,
        type: "doc_node",
        until: timeWindow.until,
      }),
      this.deps.listEvents({
        limit: LIMIT_MAX,
        project: input.project,
        since: timeWindow.since,
        source: input.source,
        type: "code_node",
        until: timeWindow.until,
      }),
      this.deps.listEvents({
        limit: LIMIT_MAX,
        project: input.project,
        since: timeWindow.since,
        source: input.source,
        type: "doc_edge",
        until: timeWindow.until,
      }),
      this.deps.listEvents({
        limit: LIMIT_MAX,
        project: input.project,
        since: timeWindow.since,
        source: input.source,
        type: "code_edge",
        until: timeWindow.until,
      }),
      this.deps.listEvents({
        limit: LIMIT_MAX,
        project: input.project,
        since: timeWindow.since,
        source: input.source,
        type: "bridge_edge",
        until: timeWindow.until,
      }),
    ]);

    const graphNodes = coalesceLatestNodeEvents([
      ...docNodeResult.results.map(toApiEnvelope),
      ...codeNodeResult.results.map(toApiEnvelope),
    ]);

    const center = graphNodes.find((event) => readNodeId(event) === nodeId) ?? null;

    const adjacentEdges = [
      ...docEdgeResult.results.map(toApiEnvelope),
      ...codeEdgeResult.results.map(toApiEnvelope),
      ...bridgeEdgeResult.results.map(toApiEnvelope),
    ]
      .filter((event) => {
        const fromNodeId = readEdgeEndpoint(event, "from_node_id");
        const toNodeId = readEdgeEndpoint(event, "to_node_id");
        return fromNodeId === nodeId || toNodeId === nodeId;
      })
      .sort(compareGraphSnapshotItems)
      .slice(0, limit);

    const neighborNodeIds = new Set<string>();
    for (const edge of adjacentEdges) {
      const fromNodeId = readEdgeEndpoint(edge, "from_node_id");
      const toNodeId = readEdgeEndpoint(edge, "to_node_id");
      if (fromNodeId && fromNodeId !== nodeId) {
        neighborNodeIds.add(fromNodeId);
      }
      if (toNodeId && toNodeId !== nodeId) {
        neighborNodeIds.add(toNodeId);
      }
    }

    const neighborNodes = graphNodes
      .filter((event) => {
        const nodeId = readNodeId(event);
        return nodeId !== undefined && neighborNodeIds.has(nodeId);
      })
      .sort(compareGraphSnapshotItems)
      .slice(0, limit);

    return {
      adjacent_edges: adjacentEdges,
      center,
      counts: {
        adjacent_edges: adjacentEdges.length,
        neighbor_nodes: neighborNodes.length,
      },
      front_door_action: "get_project_graph_neighborhood",
      neighbor_nodes: neighborNodes,
      neighborhood_limit: limit,
      node_id: nodeId,
      project: resolveGraphProjectLabel({
        fallbackProject: input.project,
        items: [
          ...(center ? [center] : []),
          ...adjacentEdges,
          ...neighborNodes,
        ],
        sourceProjects: [
          docNodeResult.project,
          codeNodeResult.project,
          docEdgeResult.project,
          codeEdgeResult.project,
          bridgeEdgeResult.project,
        ],
      }),
    };
  }

  async getProjectGraphSnapshot(input: {
    readonly project?: string;
  }): Promise<Record<string, unknown>> {
    const resultsByType = new Map(
      await Promise.all(
        GRAPH_EVENT_TYPES.map(async (type) => [
          type,
          await this.deps.listEvents({
            limit: LIMIT_MAX,
            project: input.project,
            type,
          }),
        ] as const),
      ),
    );
    let eventProject: string | undefined;
    let responseProject: string | undefined;
    let possiblyTruncated = false;
    for (const result of resultsByType.values()) {
      if (responseProject === undefined && typeof result.project === "string" && result.project.trim()) {
        responseProject = result.project;
      }
      if (result.results.length === LIMIT_MAX) possiblyTruncated = true;
      if (eventProject === undefined) {
        for (const event of result.results) {
          if (typeof event.project === "string" && event.project.trim()) {
            eventProject = event.project;
            break;
          }
        }
      }
    }
    const project = eventProject ?? responseProject ?? input.project ?? "*";

    const eventsFor = (type: GraphEventType): GraphSnapshotItem[] =>
      (resultsByType.get(type)?.results ?? [])
        .map((event) => toApiEnvelope(event))
        .sort(compareGraphSnapshotItems);

    const projectRegister = eventsFor("project_register");
    const docNodes = coalesceLatestNodeEvents(eventsFor("doc_node")).sort(compareGraphSnapshotItems);
    const docEdges = eventsFor("doc_edge");
    const codeNodes = coalesceLatestNodeEvents(eventsFor("code_node")).sort(compareGraphSnapshotItems);
    const codeEdges = eventsFor("code_edge");
    const bridgeEdges = eventsFor("bridge_edge");

    return {
      bridge_edges: bridgeEdges,
      code_edges: codeEdges,
      code_nodes: codeNodes,
      counts: {
        bridge_edges: bridgeEdges.length,
        code_edges: codeEdges.length,
        code_nodes: codeNodes.length,
        doc_edges: docEdges.length,
        doc_nodes: docNodes.length,
        project_register: projectRegister.length,
      },
      doc_edges: docEdges,
      doc_nodes: docNodes,
      front_door_action: "get_project_graph_snapshot",
      possibly_truncated: possiblyTruncated,
      project,
      project_register: projectRegister,
      snapshot_event_limit_per_family: LIMIT_MAX,
      snapshot_generated_at: new Date().toISOString(),
    };
  }
}
