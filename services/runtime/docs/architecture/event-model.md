# Event Model

Datacore's core primitive is an **event**. Everything — memory, search,
audit trail, tasks, warm-start context — is built on one append-only
event log.

## Core properties

1. **Append-only.** No UPDATE, no DELETE on the event log. Derived
   state is projected, not mutated.
2. **Timestamped at append time by the runtime.** Clients do not set
   timestamps.
3. **Source-tagged.** Every event carries the identity of the writer.
4. **Project-scoped.** Every event belongs to a project namespace.
5. **Typed.** Every event declares a type drawn from a controlled
   vocabulary in Runtime-owned `contracts/event-schemas/` plus the
   platform-owned audit schemas under
   `packages/platform-contracts/contracts/audit-events/`.

## Envelope

Every event shares this envelope:

```json
{
  "event_id": "uuid-v7",
  "timestamp": "2026-04-24T14:22:11.183Z",
  "project": "string",
  "source": "string",
  "type": "string",
  "content": "string",
  "context": { "arbitrary": "object, optional" }
}
```

Field rules:

| Field | Rule |
| --- | --- |
| `event_id` | Server-assigned UUID v7 (time-ordered). Clients never set. |
| `timestamp` | Server-assigned ISO-8601 UTC. Clients never set. |
| `project` | Required. Clients must pass the door-keeper/operator-selected project explicitly. |
| `source` | Required. Writing agent's identity (`claude-code`, `cursor`, `codex`, custom). |
| `type` | Required. Must be declared in Runtime-owned `contracts/event-schemas/` or platform-owned `packages/platform-contracts/contracts/audit-events/`. |
| `content` | Required. Primary text payload. |
| `context` | Optional free-form JSON for structured attributes that are not easily searched in `content`. |

## v1 event types

The v1 controlled vocabulary:

| Type            | Purpose                                           |
| --------------- | ------------------------------------------------- |
| `note`          | Free-form shared-memory entry                     |
| `conversation`  | Durable conversational exchange worth retaining   |
| `session_briefing` | End-of-session handoff summary for later cold start |
| `decision`      | A decision the writer wants persisted             |
| `lesson`        | Something learned, worth re-surfacing later       |
| `question`      | Async question directed at another agent          |
| `answer`        | Response to a question event                      |
| `coordination_claimed` | Coordinator claimed one runnable work lease |
| `coordination_dispatched` | Coordinator dispatched claimed work to an executor |
| `coordination_failed` | Coordinator observed dispatch/execution failure |
| `coordination_escalated` | Coordinator escalated work to a human/operator path |
| `gateway_request_recorded` | Gateway recorded attributable request intake |
| `gateway_policy_denied` | Gateway blocked a request before egress |
| `gateway_usage_recorded` | Gateway recorded billable usage for an allowed request |
| `gateway_redaction_applied` | Gateway transformed payload content before egress |
| `task_start`    | A task has been opened                            |
| `task_update`   | Progress on an open task                          |
| `task_complete` | A task has been closed as completed               |
| `task_block`    | A task is blocked                                 |
| `task_fail`     | A task has been closed as failed                  |

Additional types must be added to the owning schema root before the
runtime will accept them: Runtime-local event types under
`contracts/event-schemas/`, platform audit types under
`packages/platform-contracts/contracts/audit-events/`. Rejected events return a
`permanent_error` with class `configuration_error`.

The `question` / `answer` pair is not doc-only vocabulary. The MCP
surface ships `get_questions`, which groups recent question threads by
`context.thread_id` (or the question event ID when no explicit thread
ID is present) and reports whether each thread is still open or has a
latest answer attached.

## Derived state

Datacore projects events into two derived views:

- **Facts / entities** — structured rows (decisions, tasks, lessons,
  entities) projected from events for direct query. Live in the same
  storage adapter, in separate tables. Rebuildable.
- **Search index** — full-text index over `content` for keyword query.
  Rebuildable.

Both views are disposable. The event log is the source of truth. The
runtime can rebuild every derived view from events alone.

## Identity and auditability

`source` is still the event's single writer-identity field, but in the
shipped runtime it is no longer a purely declarative client label.

- Per-agent bearer tokens authenticate a concrete agent identity.
- Write requests must use a `source` that matches that authenticated
  identity.
- Trusted proxies may forward identity through
  `X-Datacore-Forwarded-Agent`, but only when the caller holds the
  `forward_identity` scope.
- The legacy shared bootstrap key remains available for transitional
  installs, but it does not allow forwarded identity.

For ordinary writes, `source` is therefore a verified writer identity.
When a trusted proxy forwards identity, the effective source is still
recorded in `source`, while proxy/auth metadata is attached in
`context`.

This is the audit trail: every event has a verified writer identity,
time, type, and project. No event can be written without all four.

## Platform audit families

The platform vocabulary adds two explicit audit families rather than
overloading `note` or `task_*`:

- **Coordinator events** — `coordination_claimed`,
  `coordination_dispatched`, `coordination_failed`,
  `coordination_escalated`
- **Gateway events** — `gateway_request_recorded`,
  `gateway_policy_denied`, `gateway_usage_recorded`,
  `gateway_redaction_applied`

These are still normal Datacore events. They use the same envelope,
append path, search surface, and schema validation as the v1 task and
memory event families.

## Projects

A **project** is a top-level namespace. All queries are project-scoped,
and clients must provide an explicit project selected by the
door keeper/operator. Missing project values fail closed.

Cross-project queries are explicit — clients must pass `project=*` or
supply an enumerated list.

## Schema evolution

Event shapes are **additive-only** within a major version:

- A new optional field may be added at any minor release
- A new event type may be added at any minor release
- An existing required field may not become optional
- An existing field may not change type
- A breaking change requires a major version bump and a migration
  section in `CHANGELOG.md`

Full JSON schemas for every event type live under Runtime-owned
`contracts/event-schemas/` plus platform-owned
`packages/platform-contracts/contracts/audit-events/`. The runtime validates all
incoming events against these schemas before append.

## Append-only enforcement

Append-only is enforced in the database, not just by convention.

- `events` is protected by the `datacore_prevent_event_mutation()` trigger in
  `src/adapters/storage/postgres/schema.sql`.
- `UPDATE` and `DELETE` against `events` raise unless the session explicitly
  sets `datacore.allow_event_mutation = 'on'`.
- That override exists only for controlled admin workflows such as test cleanup
  and one-off maintenance. Normal runtime writes never enable it.
- `projected_facts.source_event_id` no longer cascades on delete; the
  projection is disposable, but the source event log is not.

Append also runs in one database transaction: insert the event, project any
derived fact, then commit. A projection failure rolls the whole append back.
