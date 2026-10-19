# Graph Foundation Boundary

Last updated: 2026-05-10

## Purpose

This note documents the first narrow Runtime graph-foundation boundary
for **B3.1**.

The first slice does not attempt to land the full two-graph system. It
establishes:

- the first project-envelope event: `project_register`
- the bounded Runtime graphs feature module
- the first graph-scoped MCP read surface:
  `get_project_graph_events`

This keeps the graph stream inside existing Runtime patterns and avoids
jumping ahead to extractors or dashboards.

## Scope of B3.1

Implemented in this slice:

- `project_register` added to Runtime supported event vocabulary
- event schema: `services/runtime/contracts/event-schemas/project_register.json`
- `log_event` MCP contract now accepts `project_register`
- HTTP event union now includes `project_register`
- bounded Runtime graphs service module:
  `services/runtime/src/features/graphs/service.ts`
- first graph read tool:
  `get_project_graph_events`

Implemented in the follow-on B3.2 expansion:

- first graph event family added to Runtime vocabulary:
  - `doc_node`
  - `doc_edge`
  - `code_node`
  - `code_edge`
  - `bridge_edge`
- event schemas added under `services/runtime/contracts/event-schemas/`
- `log_event` and the HTTP event union now accept the expanded graph
  event family
- `GraphsService` can now append non-envelope graph events and read graph
  events by explicit graph event type filter

Implemented in B3.3:

- supported MCP graph write surfaces:
  - `register_project_graph`
  - `append_graph_event`
  - `append_graph_event_idempotent`
- optional supported HTTP graph write surfaces:
  - `POST /api/v1/graph/projects/register`
  - `POST /api/v1/graph/events`
  - `POST /api/v1/graph/events/idempotent`
- `get_project_graph_events` now reflects the broader Runtime-owned graph event family rather than only the original envelope slice
- public idempotent graph append now uses the same Runtime-owned identity-key semantics consumed by extractor writeback helpers

Implemented in B5.1:

- project graph snapshot read:
  `get_project_graph_snapshot`
- project-scoped graph snapshot grouped into:
  - `project_register`
  - `doc_nodes`
  - `doc_edges`
  - `code_nodes`
  - `code_edges`
  - `bridge_edges`
- per-family counts for the current visible graph event families
- per-family reads use the published list-read maximum, and the response
  includes `possibly_truncated` plus `snapshot_event_limit_per_family` so
  operators can tell when the snapshot may need a later replay/pagination
  surface

Implemented in B5.2:

- project graph replay/history read:
  `get_project_graph_history`
- project-scoped graph event history for replay with explicit filtering by:
  - `project`
  - `type`
  - `source`
  - `since`
  - `until`
- replay pagination semantics now use bounded offset continuation instead of
  timestamp-only continuation:
  - `replay_offset`
  - `next_offset`
  - `has_more`
  - `possibly_truncated`
- same Runtime-owned graph event envelope shape used by existing graph reads
- when wildcard/internal source project labels appear, Runtime resolves the
  response `project` from the first materialized graph event before falling
  back to the source project label or request scope

Implemented in B5.3:

- project graph coverage gaps read:
  `get_project_graph_gaps`
- current coverage-gap summary for:
  - `unbridged_doc_nodes`
  - `unbridged_code_nodes`
- same Runtime-owned graph event envelope shape used by existing graph reads
- explicit gap response metadata:
  - `gap_limit`
  - `counts.unbridged_doc_nodes`
  - `counts.unbridged_code_nodes`
- gap `counts.*` represent the total coalesced unbridged set after graph
  semantics are applied, while `unbridged_*` arrays remain bounded by
  `gap_limit`

Implemented in B5.4:

- project graph neighborhood read:
  `get_project_graph_neighborhood`
- one-node local graph read for:
  - `center`
  - `adjacent_edges`
  - `neighbor_nodes`
- same Runtime-owned graph event envelope shape used by existing graph reads
- explicit neighborhood response metadata:
  - `node_id`
  - `neighborhood_limit`
  - `counts.adjacent_edges`
  - `counts.neighbor_nodes`

Implemented in B5.5:

- optional supported HTTP graph read surfaces:
  - `GET /api/v1/graph/snapshot`
  - `GET /api/v1/graph/history`
  - `GET /api/v1/graph/gaps`
  - `GET /api/v1/graph/neighborhood`
  - `GET /api/v1/graph/stream`
- HTTP publication now mirrors the Runtime-owned MCP graph read family for
  snapshot, replay history, coverage gaps, and local neighborhood reads,
  and adds a dedicated live follow-on graph stream route
- graph stream handoff semantics intentionally reuse Runtime-owned history
  filters plus replay offsets instead of treating MCP keepalive SSE as a
  graph bus
- parity and focused stream/proxy tests now prove the published HTTP read surface

Not implemented yet:

- final live graph-growth dashboard polish (animation/replay-speed UI)

## Ownership

- Runtime owns graph truth and graph read surfaces.
- Coordinator does not own graph state.
- workers/humans/extractors may emit graph-growth events later, but they
  do not become graph truth owners.
- no separate graph database is introduced in this slice.

## Supported surfaces in B3.1

### Event write

Use `log_event` with:

- `type = "project_register"`

### Event read

Use:

- `get_project_graph_events`

This read is intentionally narrow and currently filters to the project
register envelope events only.

## Why this boundary exists

This slice is meant to make future graph work safer by proving that the
existing Runtime event/contract/dispatch patterns can host graph work
without introducing a new subsystem.
