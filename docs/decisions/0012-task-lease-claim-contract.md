# ADR 0012 — Task Lease Claim Contract for Coordinator-Style Work

- **Status**: Accepted
- **Date**: 2026-04-26
- **Supersedes**: none

## Context

The platform design requires Runtime to expose an atomic claim surface before Coordinator can exist as more than a polling convention.

The key early platform design question was the lease model:

- lease expiry only
- lease + heartbeat renewal
Runtime also needs a narrow first shape. The platform plan says the
first runnable-work source is tasks, not a general workflow engine and
not a mixed task/question abstraction.

## Decision

Runtime adopts a **task-first lease contract** with **expiry plus
optional explicit release**, and **no heartbeat renewal in v1**.

### Surface

Runtime publishes the claim surface on both transports:

- HTTP:
  - `POST /api/v1/tasks/claims`
  - `POST /api/v1/tasks/claims/release`
- MCP:
  - `claim_task`
  - `release_task_claim`

### Semantics

- Claims apply to **tasks only** in v1.
- A claim is atomic per `(project, task_id)`.
- Only tasks whose latest lifecycle status is one of
  `created | assigned | rework` are runnable for claim.
- A successful claim returns a `lease_id`, `claimed_at`, and
  `expires_at`.
- The authenticated claimant may release an active lease before expiry.
- If a lease expires, the task becomes claimable again without an
  explicit release.
- Runtime does **not** ship heartbeat/renewal in v1.

### Audit

Every successful claim writes a `coordination_claimed` event into the
append-only event log in the same database transaction as the lease
write.

The release operation does not write a second platform audit event in
v1. The load-bearing audit fact is which coordinator successfully
claimed the work and under which lease.

## Why this shape

### Chosen because

- It gives Coordinator a structural exclusivity boundary now.
- It avoids building a heartbeat subsystem before any Coordinator exists
  to prove the need.
- It keeps Runtime passive: lease state is operational, while durable
  audit remains in the event log.
- It keeps the first claim surface narrow and understandable for
  operators.

### Rejected now

- **Lease + heartbeat.** Rejected for v1. More moving parts, more
  timeout/renewal edge cases, and no evidence yet that explicit release
  plus expiry is insufficient.
- **Generic runnable-work abstraction.** Rejected for v1. Tasks are the
  first real work source; questions can follow once Coordinator proves
  the task path.
- **Claim by event-log convention only.** Rejected. Polling and writing
  prose events is not atomic and will double-dispatch under concurrency.

## Consequences

### Positive

- Coordinator can begin against a real atomic contract instead of a
  polling convention.
- Operators can explain why a task was or was not claimable from stable
  runtime rules.
- Runtime keeps the door open to future renewal semantics without
  breaking the base claim surface.

### Negative

- A coordinator that dies without releasing a lease waits for expiry
  instead of renewing or being fenced immediately.
- Questions and future runnable-work kinds still need a later extension
  if they become real coordinator inputs.

## Review triggers

Revisit this ADR if:

- at least one real coordinator deployment needs heartbeat renewal to
  avoid unacceptable duplicate dispatch or downtime
- questions become a first-class claimed work source
- operators need an explicit lease-observation or lease-listing surface
  beyond claim and release
