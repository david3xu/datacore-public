# ADR 0018 — Front-Door Session Boundary Events

- **Status**: Proposed
- **Date**: 2026-05-03
- **Supersedes**: none

## Context

Front-door agents — Claude Desktop, Claude Code, Cowork, future
front-door MCP clients — sit at the human-facing edge of Datacore.
They start sessions, do work against Runtime via MCP, and end
sessions. Today there is no first-class signal in the event log that
distinguishes "a session is open right now" from "no session is
active." Two real problems follow:

- **Parallel-session collision.** Two front-door agents working
  against the same Runtime — a developer running both Claude Desktop
  and Claude Code, or two operators sharing one local edition —
  cannot see each other's session boundaries. They can clobber each
  other's work in a shared working tree without warning.
- **Resumption blindness.** When a multi-day investigation pauses and
  resumes, there is no addressable session handle a future agent can
  ask about. The next agent has to reconstruct context from generic
  events (`task_update`, `decision`, `lesson`) without knowing
  whether the previous session is still in flight or finished.

DCP-AI13 introduced the `worker_session` event type for codex worker
session-id capture. The schema at
`services/runtime/contracts/event-schemas/worker_session.json`
declares `tool` as `{ "type": "string", "minLength": 1 }` with no
enum constraint — meaning any string is accepted. Codex workers
already emit these with `tool: "codex-azure"` and similar. There is
no schema obstacle to front-door agents emitting the same event type
with `tool: "claude-desktop"` or `tool: "claude-code"`.

This ADR locks the convention. It does not change the schema. It does
not introduce a new event type. It documents that the front-door
session boundary uses the existing `worker_session` surface, and
updates the team-of-specialists playbook so the discipline becomes
binding alongside the rest of the playbook's routines.

### Contract drift fix shipped alongside this ADR

While drafting this ADR I discovered that `worker_session` was
present in the central TypeScript event-type list
(`services/runtime/src/platform/events/types.ts` —
`SUPPORTED_EVENT_TYPES`) and had its own well-defined event schema
(`services/runtime/contracts/event-schemas/worker_session.json`),
but was **missing from the `log_event` MCP tool's input enum**
(`services/runtime/contracts/mcp/log_event.json`). The MCP wire
contract had drifted from the TypeScript source of truth.

The fix landed in DCP-FILTER-3-FIX: a single one-line addition
inserting `worker_session` into the enum at the position matching
the central TS list. Runtime typecheck stays clean, the full
runtime test suite (134 pass / 14 env-gated baseline) is unchanged.

**Live verification on 2026-05-03:** rebuilt the Runtime image from
source (target `runtime-source`, tagged `datacore-local-runtime:dev-routines`),
hot-swapped into the running stack, confirmed live `tools/list`
returns the 21-entry enum with `worker_session` present, and
emitted a real `worker_session` event through the `log_event` MCP
surface. Event landed cleanly with id
`019df016-ea22-76fc-b5e2-d1a6564f8b97`. The convention is
executable end-to-end on this machine; for other deployments the
fix ships when the team cuts the next local-edition release.

ADR 0009 (platform audit event vocabulary) governs which event types
exist. This ADR does not amend 0009 because it adds no new event
type; it specifies a new *use* of an existing type.

## Decision

Front-door agents emit `worker_session` events at session boundaries
using the existing schema, with the following conventions:

### At session start

The front-door agent appends one event:

- `type`: `"worker_session"`
- `source`: the agent's identity (e.g. `"claude-desktop-local"`)
- `context.tool`: a stable identifier for the front-door client
  (e.g. `"claude-desktop"`, `"claude-code"`, `"cowork"`)
- `context.external_session_id`: a session-scoped identifier the
  front-door client controls — sufficient that two parallel sessions
  produce different values
- `context.opened_at`: the session start timestamp
- `context.last_used_at`: same as `opened_at` at start
- `context.state`: `"active"`
- `context.resume_supported`: `false` for front-door clients in v1
  (front-door sessions are conversational and not currently
  resumable as a single thread; this matches the existing schema's
  honest-default for non-resumable surfaces)

### Optional at session boundaries with a task in scope

When the front-door session is operating against a specific task:

- `context.task_id`: the active task id

### At session end

The front-door agent appends a second event with the same
`external_session_id`:

- `context.state`: `"closed"`
- `context.closed_at`: the session end timestamp
- `context.last_used_at`: the session end timestamp

### What "session start" and "session end" mean

For a chat-based front-door (Claude Desktop, Claude Code), the
session boundary is a turn-based notion: a logically-distinct piece
of work the user starts. The agent uses its own judgment about when
a session begins and ends — the convention is not "every message"
but "every meaningfully-separable arc of work." A session ending
naturally at the end of a chat is the canonical case.

For a non-chat front-door (Cowork, future automation surfaces),
session start is the boundary at which the front-door takes a unit
of work to drive autonomously, and session end is when control
returns to the user or to another agent.

The convention is deliberately not enforced by Runtime in v1.
Front-door agents that ignore it produce no errors; they simply
remain invisible at the session-boundary level. Adoption is
discipline, not gating.

## Why this shape

### Chosen because

- It reuses an event type the schema already supports for exactly
  this purpose — sessions of work against Runtime — extended from
  worker tools to front-door tools by convention.
- It requires zero schema change, zero MCP tool change, zero
  Runtime code change. Adoption is purely behavioral.
- It produces a queryable session handle (`external_session_id`)
  that any future tool can address — front-door, coordinator, or
  operator.
- It reads cleanly through the existing `worker_session` projection
  (state filter, project scope, task_id scope), so any future query
  surface that already understands worker sessions inherits front-
  door visibility.
- It composes with the team-of-specialists playbook, where session
  start and session end are already named in the Specialist routine.
  This ADR fills the gap that the playbook's routine described in
  prose but had no Runtime primitive for.

### Rejected now

- **Add a new `front_door_session` event type.** Rejected. The
  shapes are identical to `worker_session`. A new event type would
  duplicate the schema, multiply the projection logic, and require
  amending ADR 0009. The existing type is the right tool.
- **Extend the `tool` field with an enum.** Rejected. The existing
  open string keeps the surface honest as new front-door clients
  appear. An enum would force a schema change every time a new
  front-door tool ships and would block the convention from being
  forward-compatible.
- **Mandatory enforcement at append time.** Rejected for v1. The
  cost of policing session boundaries at the Runtime layer is high
  and the value is unproven. The discipline ships first; if real
  front-door drift produces real problems, a later ADR can add
  enforcement.
- **Per-message events instead of per-session events.** Rejected.
  A `worker_session`-shaped event per chat turn would flood the
  event log without adding signal. The convention is "one open, one
  close, with `last_used_at` updated at substantive checkpoints if
  needed."
- **Adding `worker_session` to `log_event`'s type enum unilaterally
  in this ADR.** Done — but as a separate small task
  (DCP-FILTER-3-FIX), not folded into the ADR pass. The fix is a
  one-line addition that brings the MCP wire contract back in sync
  with the TypeScript source-of-truth list. See the "Contract drift
  fix shipped alongside this ADR" subsection above for details.

## Consequences

### Positive

- Two parallel front-door sessions become observable through the
  event log without any new tool.
- A future agent picking up an investigation can `search` for
  `external_session_id` or query `worker_session` events scoped to
  a task and see what came before.
- The team-of-specialists playbook's session-start and session-end
  routines now have a concrete Runtime primitive instead of an
  unbacked prose instruction.
- Discipline can be promoted incrementally: front-door tools that
  adopt the convention immediately benefit; ones that have not yet
  adopted it produce no regression.

### Negative

- Until every front-door client adopts the convention, querying
  `worker_session` events produces a partial picture of who is
  active. Mitigated by the playbook update making the convention
  the documented expectation.
- A non-conforming front-door tool (one that emits malformed or
  inconsistent `external_session_id` values) cannot be detected by
  Runtime in v1. Mitigated by treating the convention as honest-
  best-effort; explicit enforcement is a future ADR.
- The honest-default `resume_supported: false` for v1 means the
  convention does not yet enable resumable conversations across
  front-door restarts. That is correct; cross-session resume for
  chat-shaped front-doors is a separate, harder problem.

## Review triggers

Revisit this ADR if:

- A real workflow needs cross-session resume for a chat-shaped
  front-door, requiring `resume_supported: true` semantics for
  front-door sessions.
- The volume of front-door `worker_session` events becomes a
  performance problem for projection queries that mix front-door
  and worker entries.
- Front-door drift produces concrete coordination failures that
  Runtime-side enforcement could prevent.
- A second non-chat front-door tool emerges and the convention's
  meaning of "session" needs to be sharpened.

## Subsequent operational guidance

The `log_event` references in this ADR describe the Runtime MCP tool
that this ADR's fix landed `worker_session` into. That tool is currently
exposed on the `implementation_worker`, `lifecycle_operator`, and
`memory_specialist` bundles — not on `front_door`. Front-door agents
write session boundary intent through planning-ledger writes and
`request_task_action` instead; the operational reference for the
front-door tool surface is
`docs/operations/front-door-mcp-tool-surface.md`. This ADR's decision
content is not retroactively changed by that scoping.
