# ADR 0026 — Executor Capability Projection Is Runtime-Owned Table State

- **Status**: Accepted
- **Date**: 2026-08-08
- **Accepted-on**: 2026-08-08
- **Supersedes**: ADR 0021 section 2 transport only, specifically the requirement that Runtime read the executor capability projection from a filesystem path. ADR 0021's decision that preflight reads from a projection rather than from Coordinator filesystem state is unchanged and reinforced.
- **Relates to**: ADR 0019 (project required on all Runtime write events), ADR 0021 (`wake_worker` dispatch preflight via executor capability projection), ADR 0025 (Azure hybrid hosting, item C2), `docs/archive/architecture/azure-hybrid-deployment-plan.md`

## Context

ADR 0021 established that `wake_worker` dispatch preflight reads a projection
published by Coordinator, rather than reaching into Coordinator's own state. The
transport chosen was a JSON file: Coordinator writes it, Runtime read-mounts the
same host directory at the same in-container path so no path override is needed.

ADR 0025 moves Runtime and Coordinator to separate hosted containers, which breaks
that shared mount. Its item C2 records the direction, that Coordinator publishes
the projection to Runtime through an API rather than a file, but deliberately left
the storage semantics open because they are an architectural question rather than an
implementation detail.

Three options were considered. This ADR records the choice and, at the platform
owner's request, the reasoning for the two rejections, because both rejections rest
on substantive grounds rather than on effort.

## Decision

Runtime owns the executor capability projection as **mutable table state**, written
through an authenticated API surface and read directly by dispatch preflight.

### What is borrowed from `task_leases`

The table follows the conventions of `task_leases` in
`services/runtime/src/adapters/storage/postgres/schema.sql`, specifically: a row
representing current operational state rather than an append-only log, explicit
`timestamptz` columns rather than inferred freshness, and `CREATE TABLE IF NOT
EXISTS` with named indexes in the same schema file.

**Only the shape and conventions are borrowed, not the scoping dimension.**
`task_leases` is keyed on `(project, task_id)` because a lease is a per-project,
per-task fact. The executor capability projection is neither. Nothing about this
decision implies project-scoped keying, and reading `task_leases` as a template for
the key rather than for the shape would reintroduce exactly the mismatch that
rejected the event-model option below.

### Uniqueness key

The uniqueness key is **`coordinator_agent_id` alone**. One row per Coordinator
identity; republishing replaces that row rather than appending.

The projection is a per-Coordinator assertion of what one Coordinator instance can
dispatch. Its `capabilities` entries carry project matchers, so project is a field
inside the payload rather than a dimension of the row. Keying on anything narrower
than `coordinator_agent_id` would fragment one Coordinator's capability set across
multiple rows that preflight would then have to reassemble; keying on anything wider
would require a dimension the data does not have.

This key assumes a single Coordinator instance. That is not a forecast: multi-instance
Coordinator is a standing exclusion on the plan of record. `plan.md` line 134 lists it
among items explicitly not on the current horizon without a superseding ADR, and
`services/coordinator/plan.md` line 180 repeats the exclusion. Compose runs Coordinator
as a single service with no replica configuration.

The consequence is that the assumption cannot be violated silently. Introducing
multi-instance Coordinator requires its own superseding ADR before any code lands,
and the review trigger below names this constraint as one of the things that ADR
would have to revisit. The failure mode is a blocked process gate, not a row
overwritten in the dark.

## Rejected: append as an event and project on read

Rejected because **the data does not fit the event model**, not because the work is
larger.

ADR 0019 requires `project` on every Runtime write event, with no silent fallback.
The executor capability projection is per-Coordinator: it enumerates the executor
profiles one Coordinator instance has loaded, and the profiles themselves carry
project matchers rather than belonging to a project. Forcing it into the event model
would mean either inventing a synthetic project value, which ADR 0019 exists to
prevent, or fragmenting one Coordinator's capability set across many project-scoped
events and reassembling it on read.

That is a genuine modelling mismatch. Event sourcing is the right default here for
things that happened; a capability set is a thing that currently is.

## Rejected: in-memory with republish on Coordinator startup

Rejected because **the restart gap is routine here, not an edge case**, and because
its failure mode was never specified.

This platform ships frequently: nine releases landed in a handful of days during the
session in which this decision was taken. Runtime restarts are therefore normal
operations, not rare events. In-memory state means that after every Runtime restart
there is a window in which capability data is absent or stale until Coordinator
republishes.

The option never specified what `wake_worker` does inside that window. Block
dispatch, allow it blind, or retry? That unstated-failure-mode shape is the same
class of defect repeatedly found and corrected across the surrounding work, and
introducing another instance of it deliberately would be a poor trade for saving a
migration.

## Consequences

- Mutable state in an event-sourced store is an existing, accepted exception rather
  than a new one. `task_leases`, `agents`, and `projected_facts` already occupy that
  category. This decision extends a precedent instead of establishing one.
- Dispatch preflight stays synchronous and on the hot path, reading current state
  with a single indexed lookup rather than folding a stream.
- The projection survives Runtime restarts, which removes the unspecified window
  described above rather than documenting it.
- Runtime gains a write surface that Coordinator is authorised to call, which is a
  new trust edge between the two services and needs the same per-agent
  authentication as any other write under ADR 0008.
- The filesystem path remains supported during migration. Retiring it, along with
  the Compose mount, is sequenced separately because a third consumer reads the file
  directly: `deploy/local-edition/support/datacore-status.ts` is a host CLI, not a
  container, and moving Runtime off the mount does not fix it.
- Freshness semantics move with the data. Staleness is currently judged on the
  payload's `generated_at`, and it stays judged on `generated_at` rather than
  moving to the row's `stored_at`: `generated_at` records when the capability set
  was actually true, while `stored_at` only records when Runtime received it, so a
  Coordinator republishing an old projection would look fresh under `stored_at`
  and correctly look stale under `generated_at`. The read surface returns
  `stored_at` and `age_seconds` alongside it for observability. The existing
  `unknown` preflight reasons for missing, unreadable, and stale projections gain
  table-state equivalents rather than being overloaded, because a file remediation
  tells an operator to inspect a path that stops being authoritative.

## Review Triggers

Revisit if:

- Coordinator becomes multi-instance, which is currently excluded by `plan.md` and
  `services/coordinator/plan.md` and would require its own superseding ADR. That ADR
  must revisit the `coordinator_agent_id` uniqueness key, since one row per
  Coordinator identity stops being sufficient the moment identities multiply behind
  a shared role.
- The projection grows large enough that a single row is the wrong granularity.
- A second writer appears. The table assumes Coordinator is the sole publisher.
- Runtime gains a general mechanism for service-published current state, which would
  make this table a candidate for folding into it.
