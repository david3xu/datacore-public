# ADR 0001 — Coordinator MVP Scope

- **Status**: Accepted
- **Date**: 2026-04-26
- **Supersedes**: none

## Context

Coordinator now has a real Runtime contract to build against:

- per-agent identity and forwarded identity from Runtime ADR 0008
- platform audit vocabulary from Runtime ADR 0009
- deploy-topology rules from Runtime ADR 0010
- compatibility discipline from Runtime ADR 0011
- task-first lease semantics from Runtime ADR 0012

That closes the preconditions named in the Coordinator strategic plan.
What remains open is **scope discipline**. Without a first Coordinator
ADR, the repo can drift into parallel executor modes, question handling,
or generic workflow features before the MVP exists.

The repo-local platform interaction model and accepted ADR set already
imply a narrow MVP shape. This ADR turns that into Coordinator's
binding implementation scope.

## Decision

Coordinator MVP is intentionally narrow.

### Work source

Coordinator handles **Runtime tasks only** in MVP.

- source of work: Runtime task lifecycle
- not in MVP: question threads

This resolves platform open question #2 in favor of tasks-only first.
Question handling is a later expansion only after task dispatch is
proven end-to-end.

### Executor mode

Coordinator MVP ships exactly one executor mode: **`cli`**.

- executor profile fields follow the platform design:
  `executor_id`, `mode`, `target_agent`, optional `projects`,
  `command`, `env_allowlist`, `timeout_seconds`, `max_parallelism`,
  optional `working_directory`
- not in MVP: webhook / HTTP executors

### Availability

Coordinator MVP assumes **single active Coordinator instance**.

Runtime's lease contract is still authoritative, but multi-instance
operational support is deferred out of MVP. Platform-4 may harden
toward it later; MVP does not claim it.

### Claim model

Coordinator does **not** define its own claim semantics.

It adopts Runtime ADR 0012:

- task-first claims
- expiring leases
- optional explicit release
- no heartbeat renewal in v1

Coordinator consumes that contract; it does not wrap it in a second
lease layer.

### Retry and escalation

Coordinator MVP includes:

- bounded retry
- explicit `coordination_failed` audit on failed attempts
- explicit `coordination_escalated` audit when automation stops and
  hands the work to a human/operator/manual path

Retry budget details may be refined by a later Coordinator-local ADR,
but the existence of bounded retry plus escalation is part of MVP now.

### Audit contract

Coordinator's core audit trail is:

- Runtime-emitted `coordination_claimed` from the claim path
- `coordination_dispatched`
- `coordination_failed`
- `coordination_escalated`

These are not optional commentary events. They are the primary operator
record of Coordinator behavior.

## Explicitly out of scope

Coordinator MVP does **not** include:

- question handling
- multiple executor modes
- multi-instance support
- heartbeat-based lease renewal
- generic workflow programming / DAGs
- direct Gateway integration
- separate durable storage

## Consequences

### Positive

- The first Coordinator build stays small enough to verify end-to-end.
- Runtime + Coordinator can prove real workflow value before scope
  expands.
- Future Platform-3 tasks now have a binding target and cannot silently
  widen themselves.

### Negative

- Users wanting question dispatch or webhook executors wait for later
  bundles.
- Single-instance MVP means availability claims stay modest until
  Platform-4 hardening lands.

### Neutral

- Runtime remains the source of truth for identity, audit, and claim
  semantics.
- The Coordinator repo may still introduce later ADRs for retry-budget
  defaults, executor config format, or readiness details, as long as
  they stay inside this scope.

## Relationship to other decisions

- Runtime ADR 0008 — Coordinator authenticates as itself and may use
  forwarded identity only with the `forward_identity` scope
- Runtime ADR 0009 — Coordinator audit events are published contracts,
  not prose conventions
- Runtime ADR 0010 — Coordinator remains an optional component and a
  Runtime client
- Runtime ADR 0011 — any claimed Runtime + Coordinator support row must
  be backed by CI
- Runtime ADR 0012 — Coordinator consumes the task-first lease contract
  rather than redefining it

## Review triggers

Revisit this ADR if:

- task dispatch is proven and question handling becomes the next real
  demand
- a customer requires a non-CLI executor before MVP is complete
- multi-instance support becomes necessary before the single-instance
  MVP can ship
