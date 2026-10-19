# ADR 0023 — Decision Supersession and Effective-Decision Projections

- **Status**: Accepted
- **Date**: 2026-05-27
- **Accepted-on**: 2026-05-27 (Runtime projection slice landed)
- **Supersedes**: none
- **Relates to**: ADR 0022 (Runtime-owned task brief — `controlling_decisions` filtering)

## Context

Decision events are durable facts in the Runtime event log. Today every `decision` event is treated as equally current in:

- `warm_start` layer L2 ("Recent decisions")
- `get_facts(type=decision)`
- `warm_start.task_brief.controlling_decisions` (ADR 0022 Phase A shipped with placeholder `status: "open"` for all rows)

When a team revises a decision, the old record remains in the log (correct for audit) but projections still surface it alongside the replacement. Front-door agents and workers therefore see stale controlling decisions unless they manually reconcile the chain.

ADR 0022 explicitly deferred supersession-aware filtering to this ADR.

## Decision

Decision events gain two optional context fields (via `_memory-context.json`, additive):

| Field | Type | Meaning |
| --- | --- | --- |
| `decision_status` | `open` \| `provisional` \| `effective` \| `superseded` | Declared lifecycle of this decision record |
| `supersedes_event_id` | UUID string | When set, this decision replaces the referenced prior decision event |

### Projection rules

1. **Legacy default** — events with neither field behave as `decision_status: effective` (no customer-data migration required).
2. **Explicit superseded** — `decision_status: superseded` always excludes the row from default projections.
3. **Implied superseded** — when decision B declares `supersedes_event_id: A`, decision A is treated as `superseded` in projections even if A lacks an explicit status (B is the successor).
4. **Default read surfaces** — `warm_start` L2, `get_facts` for `type=decision`, `front_door_briefing.recent_decisions`, and `task_brief.controlling_decisions` exclude superseded rows. Non-superseded rows retain their declared status (`open`, `provisional`, `effective`, or legacy-implied `effective`).
5. **Audit preservation** — superseded events remain in the event log and facts projection table; filtering is read-path only.

### Out of scope (this slice)

- `search` post-filtering (FTS index lacks supersession join; callers should prefer `get_facts` for decision inventory)
- Persisting derived status onto fact rows at projection rebuild time (read-time resolution is sufficient for current scale)
- `register_decision_supersession` MCP tool (callers set context on `log_event(type=decision)`)

## Consequences

- Coordinators and front-door agents can mark replacement decisions without deleting history.
- ADR 0022 `controlling_decisions.status` reflects resolved vocabulary values instead of the Phase A `"open"` placeholder.
- Chain resolution requires loading the project's decision index (bounded by `LIMIT_MAX`) before applying caller `limit` — acceptable for current project sizes.

## Review Triggers

Revisit if:

- Decision volume per project routinely exceeds `LIMIT_MAX` and supersession chains truncate incorrectly.
- Search must become supersession-aware without a dedicated decision read model.
- A write-time materialized `effective_decisions` projection is needed for Coordinator dispatch rules.
