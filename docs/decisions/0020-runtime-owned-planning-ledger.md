# ADR 0020 — Runtime-Owned Planning Ledger

- **Status**: Accepted
- **Date**: 2026-05-04
- **Supersedes**: none

## Context

Datacore already has policy-directed routing. Runtime owns task and
lifecycle truth; front doors can request lifecycle actions through
`request_task_action`; Coordinator reads Runtime task/team state,
claims runnable tasks, matches executor profiles, dispatches workers,
and records observations. Routing is not the missing primitive.

The missing primitive is durable planning state for open-ended work.

Today, a task is the unit of execution. That works well when the shape
of the work is already known: create a task, route it, dispatch a
worker, review it, request rework or close it, and enforce required
evidence and lesson capture through Runtime lifecycle readiness.

For open-ended work, however, the plan itself evolves before all tasks
are known. The human or front-door agent still carries that state in
chat context or markdown notes:

- current understanding of the goal
- assumptions and constraints
- decomposition into sub-goals
- blockers and unknowns
- rejected approaches
- which sub-goals became tasks
- why the plan changed
- which decisions, reviews, evidence, rework, and lessons are linked

Datacore already has append-only `decision`, `lesson`, task, review,
gateway, coordination, and session events. Those are important, but
they do not form a first-class, live, revisioned plan-of-approach.

The architecture note
`docs/architecture/runtime-owned-planning-ledger.md` frames this as the
`DCP-LEDGER1` bundle. This ADR captures the accepted binding decision for the implemented
`DCP-LEDGER1` bundle.

## Decision

Add a **Runtime-owned planning ledger** as the Datacore primitive for
open-ended planning state.

A planning ledger is a revisioned, event-backed artifact that records
how a goal is understood, decomposed, revised, and linked to execution
artifacts over time. It is owned by Runtime and projected from Runtime
events. It does not replace task lifecycle truth or Coordinator
routing.

### Core rules

- Runtime owns ledger writes, reads, validation, persistence, and
  projection.
- Ledger writes append events; current ledger state is a projection.
- Each revision records source, timestamp, revision number, and change
  rationale.
- Ledger items can link to tasks, decisions, evidence, review verdicts,
  rework, lessons, and session events.
- Ledger state is planning state. Task lifecycle remains execution
  truth.
- If a ledger and task lifecycle disagree, task lifecycle truth wins.
- Coordinator does not interpret ledger semantics in the first bundle.
- Gateway does not own or gate ledger progression.
- Workers do not gain free self-handoff through ledger state.

### Initial ledger operations

The first public surface should support these operations:

| Operation | Meaning |
|---|---|
| create ledger | Start a ledger for an open-ended goal in a project. |
| revise ledger | Add a new revision with changed goal text, assumptions, items, or rationale. |
| link item | Link a ledger item to an existing task, decision, evidence event, review verdict, rework task, lesson, or session. |
| read ledger | Read the projected current ledger state plus revision history summary. |
| close ledger | Mark the ledger closed when its linked execution path is complete or abandoned. |

`DCP-LEDGER1-2` implements these operations with append-only,
replay-deterministic ledger events.

### First consumer

The first consumer is the front door. A front-door agent can use ledger
tools to capture evolving decomposition before it creates or updates
implementation tasks. This gives later agents and humans a durable plan
artifact instead of requiring them to reconstruct intent from chat
history.

### Relationship to routing

The ledger can describe proposed work and link to tasks, but routing
still happens through the existing path:

1. Runtime task state and lifecycle readiness identify runnable work.
2. Coordinator polls Runtime for runnable tasks.
3. Coordinator claims a task lease.
4. Coordinator reads Runtime task/team state.
5. Coordinator applies explicit lifecycle action hints where valid.
6. Coordinator matches executor profiles by project, phase, task type,
   and assigned target.
7. Coordinator dispatches and observes execution.

No ledger field may directly select a worker, bypass a claim, skip
review, mark a task complete, or satisfy required evidence by itself.

## Consequences

### Positive

- Open-ended work gains a durable planning artifact.
- Front-door sessions become easier to resume because the plan lives in
  Runtime rather than only in chat memory.
- Decisions, tasks, evidence, rework, lessons, and sessions can be
  connected through a single projected planning view.
- Datacore can model "we are still figuring out the plan" without
  weakening existing lifecycle gates.
- The architecture remains compatible with policy-directed routing.

### Negative / costs

- Runtime gains another projection surface and event family.
- Front-door agents need discipline around when to create and revise a
  ledger instead of writing ad hoc chat summaries.
- Poor ledger hygiene could create noisy planning state if revisions are
  too frequent or too vague.
- The first implementation must avoid overreaching into autonomous
  planning, semantic quality scoring, or Coordinator route changes.

### Non-goals

This ADR does not approve:

- a new planner service
- agent self-handoff
- dynamic worker discovery
- semantic completion scoring
- replacing executor-profile routing
- replacing `request_task_action`
- Gateway workflow control
- automatic task completion from ledger state
- a project-management UI

## Implementation Plan

This ADR is implemented by the `DCP-LEDGER1` bundle:

| Task | Goal |
|---|---|
| `DCP-LEDGER1-1` | Accepted this ADR and aligned the architecture note and plan. |
| `DCP-LEDGER1-2` | Added Runtime ledger event vocabulary and schemas. |
| `DCP-LEDGER1-3` | Added Runtime ledger projection and replay tests. |
| `DCP-LEDGER1-4` | Added Runtime MCP/HTTP tools for ledger create/revise/read/link/close. |
| `DCP-LEDGER1-5` | Linked ledger items to existing lifecycle artifacts without changing their authorities. |
| `DCP-LEDGER1-6` | Added proof and docs for idea -> ledger -> tasks -> existing routing -> lifecycle close. |

## Rejected Alternatives

### Use markdown planning docs only

Rejected. Markdown is useful for human communication, but it is not a
Runtime-owned, queryable, revisioned, replay-deterministic artifact.
It would leave planning state outside the platform truth model.

### Put planning in Coordinator

Rejected. Coordinator is the workflow plane for claim, route, dispatch,
and observe. Making it own planning state would create a competing
workflow database and blur the current Runtime-owned lifecycle model.

### Let workers self-route from the ledger

Rejected. Datacore's enterprise-trust posture depends on governed
routing. Workers can propose next steps in ledger revisions, but
Coordinator routing remains policy-directed.

### Make the ledger satisfy lifecycle gates

Rejected. Ledger links can point to evidence, decisions, reviews, and
lessons, but the linked artifacts themselves remain the lifecycle
authority. A ledger item saying "review done" is not a review verdict.

### Implement semantic convergence now

Rejected for the first bundle. Semantic convergence may be valuable
later, but `DCP-LEDGER1` should prove durable planning state first and
leave task completion gates structural/evidence-based.

## V1 Decisions

`DCP-LEDGER1` resolves the first implementation shape as follows:

- Ledger ids are human-provided at the public contract surface.
- Ledger status is constrained to `open`, `closed`, and `abandoned`.
- Ledger item status is constrained to `open`, `blocked`, `done`, and
  `abandoned`.
- Revisions are append-only snapshot-style events with explicit revision
  numbers and rationale.
- The first read API returns projected current state plus revision
  summaries.
- Workflow templates from ADR 0017 do not instantiate ledgers directly
  in this bundle.

Future bundles may revisit these decisions with evidence, but not by
weakening Runtime lifecycle authority or Coordinator routing policy.
