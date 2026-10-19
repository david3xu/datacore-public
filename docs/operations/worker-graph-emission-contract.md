# Worker Graph Emission Contract

Last updated: 2026-05-16

## Purpose

This document defines the first worker graph-emission contract for the
parallel worker-fleet / graph-growth stream.

It answers one question:

> How should workers, humans, and extractors emit graph-growth events
> once the Runtime graph foundation exists, without creating a second
> truth store or a fourth service plane?

This started as the contract/protocol document for the **B2** slice.
Runtime now has graph event types and graph writes. Graph emission remains
additive for ordinary tasks, but it becomes a completion gate when a task
declares graph-backed evidence keys in `required_evidence`.

## Relationship to current workflow implementation

This document is a **parallel stream companion** to the current
workflow-productization implementation plan.

It does **not** replace:

- `docs/architecture/whole-codebase-implementation-plan.md`
- `docs/architecture/workflow-productization-task-breakdown.md`
- `docs/architecture/workflow-productization-mini-plan.md`

The current workflow/front-door helper family remains the active
implementation authority for Stream A.

This contract belongs to Stream B:

- worker-fleet explicit layout
- worker graph-emission contract
- Runtime graph foundation
- graph growth mechanisms and extractors
- snapshot/replay graph reads
- live graph-growth dashboard

## Core rules

### Rule 1 — Runtime remains graph truth

Graph truth must live in Runtime once graph event types and projections
exist.

Workers, humans, and extractors may emit graph-growth events, but they
must not own graph truth.

Do not create:

- a worker-owned graph database
- a Coordinator-owned graph state store
- a dashboard-owned graph store
- a sidecar document graph cache that becomes the source of truth

### Rule 2 — graph emission is additive unless required evidence asks for it

Graph events do **not** replace:

- `context.evidence`
- review verdicts
- lessons
- worker session events
- planning-ledger links
- Runtime task history

Graph emission is a supporting signal by default. It is a hard lifecycle
gate only when the task declares a graph-backed evidence key such as
`code_graph_updated`, `doc_graph_updated`, or `doc_code_bridge_updated`.
In that case, workflow completion depends on both the evidence string and
a matching task-scoped graph event.

### Rule 3 — workers are emitters, not graph owners

Workers may describe:

- documents touched
- code entities touched
- code-to-code relationships discovered
- doc-to-code relationships discovered
- handoff or coordination bridge relationships

But workers do not own graph schema, projection rules, or final graph
truth.

### Rule 4 — source attribution must be explicit

Every graph-growth event must preserve who produced it.

The source must distinguish between:

- human/front-door emission
- worker emission
- extractor emission
- later system or migration emission if added intentionally

This is required so Runtime can later answer:

- who asserted this graph edge?
- was this edge created by a worker, a human, or an extractor?
- should this edge be treated as direct evidence, derived evidence, or
  a best-effort suggestion?

## Source attribution conventions

Recommended source classes:

| Source class | Example source value | Meaning |
| --- | --- | --- |
| Front door / human | `human:claude-desktop` | Human-facing front door emitted or confirmed a graph-growth event |
| Worker | `codex-worker@gpt-6-luna`, `codex-review@gpt-6-luna` | A concrete worker identity emitted the event |
| Extractor | `extractor:typescript-imports`, `extractor:markdown-docs` | A deterministic extraction pass derived the event |
| Batch/import tool | `system:graph-migration` | Controlled migration or rebuild logic emitted the event |

Guidance:

- prefer the actual worker identity for worker-driven graph events
- prefer an `extractor:*` namespace for derived extractor events
- keep source strings stable and machine-readable
- do not collapse all non-human emitters into one generic `system`

Current landed local alignment:

- Runtime graph tests and Local Edition graph reads now consistently use
  `human:claude-desktop` for the current human/front-door example source
- the TypeScript extractor emits `extractor:typescript-imports`
- the Markdown extractor emits `extractor:markdown-docs`
- the current bridge-edge derivation also emits `extractor:markdown-docs`
  because that signal is derived from a Markdown/doc pass rather than a
  separate worker-owned or bridge-owned source namespace
- worker-authored graph events should continue to use the concrete
  worker identity (for example `codex-worker@gpt-6-luna`) instead of a
  generic `worker` label
  source

## Event classes

Runtime graph writes distinguish these event classes:

| Intent | Meaning |
| --- | --- |
| `doc_node` | A document is relevant as a graph node |
| `doc_edge` | One document points to or depends on another |
| `code_node` | A code entity is relevant as a graph node |
| `code_edge` | One code entity references or depends on another |
| `bridge_edge` | A cross-graph relationship exists between doc and code |

Runtime schema files define the exact event shape. Workers satisfying
task evidence gates must include task scope on graph events, preferably
`context.task_id`.

## When workers may emit graph-growth events

Workers may emit graph-growth events when they have direct, task-relevant
knowledge of a graph change.

Good examples:

- an implementation worker adds a new code entity or dependency and can
  identify it explicitly
- a reviewer links a design doc to a code change as part of review
  evidence
- a front door confirms that a task materially created a doc-to-code
  bridge relationship worth preserving

Poor examples:

- speculative graph emission from vague chat text
- emitting broad repo graphs from one task’s narrow local change without
  evidence
- replacing real extractors with hand-written worker guesses where a
  deterministic extractor should later own the signal

## When extractors should emit instead

Prefer extractors instead of direct worker emission when:

- the relationship is derived mechanically from code structure
- the relationship is derived mechanically from Markdown/doc links
- the worker would only be restating a deterministic parse result
- the data must be repeatable and idempotent across rebuilds

Examples:

- TypeScript import/reference graph edges
- Markdown link graph edges
- repository-wide code-node discovery
- Markdown-derived doc-to-code bridge edges when the relationship comes
  from explicit `.md -> .ts/.tsx` references

The worker contract should not force human/worker emitters to duplicate
what extractors can later produce more reliably.

## Emission timing

Graph emission is **observable and best-effort** unless a task declares
graph-backed evidence in `required_evidence`.

Initial timing rules:

- a worker may emit graph-growth events during or after task execution
- a front door may emit or confirm graph-growth events when closing a
  task or validating review context
- extractors may emit graph-growth events during explicit graph rebuild
  or replay passes
- failed or blocked tasks may still emit supporting graph information,
  but that does not imply the task completed successfully
- a worker must emit task-scoped graph events before completion when the
  task declares `code_graph_updated`, `doc_graph_updated`, or
  `doc_code_bridge_updated`

Do not require graph emission before:

- a task can move to review
- a task can complete, unless graph-backed evidence was explicitly
  declared
- a close transition can proceed

The forced discipline gate is defined in
[`docs/operations/forced-code-doc-discipline.md`](forced-code-doc-discipline.md).

## Non-goals

This contract does **not** yet do the following:

- define Runtime graph projection tables or snapshot storage
- require workers to emit graph-growth events on every task
- make graph emission part of every review/rework/close gate
- build the dashboard
- define streaming APIs

Graph projections, deterministic extractor coverage, snapshot/replay
growth, and dashboards remain later phases.

## Relationship to existing worker evidence contract

`docs/operations/ai-worker-evidence-contract.md` remains authoritative
for worker lifecycle evidence.

This graph-emission contract is deliberately narrower:

- worker evidence proves workflow completion/review/rework/close state
- graph emission describes graph truth that Runtime can project and expose
- graph-backed evidence bridges the two when a task explicitly requires
  it

The two should coexist, but neither replaces the other.

## Implementation guidance for later phases

When B3 begins, implement graph work by extending existing owners:

- Runtime event log
- Runtime contract JSON
- runtime-contracts package
- MCP/HTTP registration patterns
- Runtime feature modules (likely `services/runtime/src/features/graphs/`)

Do not build a parallel graph subsystem outside those existing product
boundaries.
