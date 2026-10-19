# ADR 0028 — Worker Registry And Presence Are Runtime-Owned State

- **Status**: Accepted
- **Date**: 2026-08-14
- **Accepted-on**: 2026-08-21
- **Relates to**: ADR 0019 (project required on Runtime write events), ADR 0021 (`wake_worker` dispatch preflight), ADR 0025 (Azure hybrid hosting, items C1 to C4), ADR 0026 (Runtime-owned executor capability projection), ADR 0027 (bridge pulls dispatch intents), `docs/archive/architecture/azure-hybrid-deployment-plan.md`

## Context

ADR 0025 named four couplings that block hosting. Three have been resolved: C1 by
ADR 0027, C2 by ADR 0026, C3 by remote identity minting. Hosting Runtime, Coordinator
and Gateway then surfaced two more couplings of the same family, neither of which was
identified as a coupling at the time.

**C5, worker registry and presence.** Two gates stand between a task and a worker, and
both read host filesystem paths:

- Runtime's dispatch preflight checks the assigned worker against the worker registry at
  `DATACORE_WORKER_REGISTRY_PATH`. An unregistered worker blocks the task regardless of
  executor configuration.
- Coordinator's launcher presence check blocks any bridge-targeting profile unless the
  assigned worker also has current presence at `DATACORE_WORKER_PRESENCE_PATH`.

A local install populates both from its bootstrap path. A hosted Runtime has no such
step, so the hosted deployment mounted both from Key Vault secrets. That works for the
registry, which changes when the roster changes. It does not work for presence, and the
reason is a semantic mismatch rather than a configuration error:

- The bridge rewrites presence every 10 seconds
  (`DATACORE_WORKER_PRESENCE_HEARTBEAT_INTERVAL_SECONDS`), and a worker counts as live
  only inside a 120 second window (`DATACORE_WORKER_PRESENCE_STALE_AFTER_SECONDS`).
- A Key Vault secret mounted into a container is fixed for the life of the revision.
  Container Apps does not re-resolve Key-Vault-backed secrets on a revision restart; only
  a change that provisions a genuinely new revision does.

So a hosted Runtime reads a presence snapshot that is stale within about two minutes of
deploy and never recovers. Every subsequent dispatch to a local worker blocks as not
live. Keeping Coordinator local does not avoid this, because Runtime reads presence too.

**C6, project-to-workspace mapping.** `DATACORE_WORKER_PROJECT_WORKSPACES` maps a project
to the host worktree a worker should run in. It is duplicated: the bridge needs it to
launch in the right directory, and Coordinator needs it only to decide whether a dispatch
is possible at all. The event log holds twelve `task_block` events with reason
`project_workspace_mapping_missing` between 2026-05-30 and 2026-08-07, every one on a
project that was new at the time, and the remediation the Coordinator emits is to edit the
same value in two services and restart the bridge.

Hosting makes the duplication worse rather than merely redundant. Coordinator now derives
candidate workspace paths from its own container filesystem, so the paths it suggests are
rooted in the container's home directory rather than on the host where the worktrees
actually exist. Those suggestions are visible in the blocked events and are not usable as
written.

## Decision

**Runtime owns worker registry, worker presence, and project-to-workspace mapping as
mutable table state, written through an authenticated API and read directly by the gates
that consume them.** Filesystem paths remain supported as a fallback source, so local
installs are unaffected and no bootstrap path has to change.

This follows ADR 0026 exactly rather than inventing a second pattern. Same shape: one row
per publishing identity, envelope validation at the boundary, deep validation left to the
existing shape normalizer, project as a field inside the payload rather than a dimension of
the row.

### Storage, and why presence differs from the projection

Presence is high-frequency overwrite traffic, not append-only history. At a 10 second
heartbeat per worker it is the highest write-rate surface in the platform, and none of the
history has value: only the most recent heartbeat is ever read, and it is read against a
window that discards anything older than 120 seconds.

So presence is a table with one row per publishing bridge identity, upserted, exactly as
`executor_capability_projections` is, and deliberately **not** an append-only event
stream. Writing 8,640 events per worker per day into the event log to serve a read that
only ever wants the latest one would trade a real cost for a history nobody queries.

The registry and the workspace mapping change rarely and could justify either shape. They
use the same table shape as presence for one reason: they are read together with presence,
in the same request, by the same readiness check. One read path is worth more than a
theoretical fit.

### Reader precedence

A reader resolves in this order, and reports which source answered:

1. Runtime table state, when a row exists and is within its freshness window.
2. The configured filesystem path, when it exists.
3. Missing, which stays a valid state rather than an error, matching current behaviour.

Reporting the source is not decoration. The existing presence loader already returns
provenance because liveness is only as trustworthy as the load, and a missing file makes
every worker look not live, which is indistinguishable from an idle fleet. That property
must survive the move, so the resolved source is part of the response rather than an
internal detail.

### Migration sequence

Dual write, then flip the reader, then drop the file. Same order ADR 0026 used, for the
same reason: an API publish failure masked by a successful file write is the failure mode
to avoid, so the API publish logs its own failures observably rather than falling back
silently.

ADR 0026's own filesystem write is removed as part of this work. It still writes both, so
C2 is currently half open, which is how a commit message and the deployment plan came to
disagree about whether C2 was implemented.

### What Coordinator stops owning

Coordinator keeps publishing its executor capability projection. It stops holding a second
copy of the workspace mapping: its check becomes a read against Runtime, which removes the
two-services-one-value problem and the container-rooted path suggestions with it. The
bridge remains the only component that resolves a mapping to a real directory, because it
is the only one that runs on the host.

## Consequences

- Hosted dispatch to local workers becomes possible at all, which is the immediate
  motivation. Presence stops being frozen at deploy time.
- Two Key Vault secret mounts leave `infra/hosted/runtime.bicep`, and with them the need to
  provision a new revision to refresh operational state.
- A new project needs its mapping registered once, through an API, rather than edited in
  two env files with a restart. The twelve historical blocks become a single preflight
  call.
- Runtime takes on a write path whose rate is set by worker count rather than by human
  action. At the current roster this is negligible; it is recorded because it is the first
  such surface and the reasoning should not have to be reconstructed later.
- The filesystem fallback means two sources of truth exist during migration. That is
  deliberate and time-boxed, and the reader reports which one answered so the ambiguity is
  observable rather than silent.

## Alternatives considered

**Keep the Key Vault mounts and accept staleness.** Rejected because the mount cannot
express a 10 second heartbeat at all. This is not a tuning problem with a better interval;
a fixed value cannot represent a liveness signal.

**Mount an Azure Files share for both files.** Rejected for the same reason ADR 0025
rejected it for the projection: it preserves a filesystem side channel on a dispatch-time
path, and it also does not work here, since the writer is a process on a laptop rather
than another container in the same environment.

**Have Runtime poll the bridge for presence.** Rejected because it inverts C1. The bridge
deliberately has no inbound address, which is the whole point of ADR 0027.

**Put presence in the event log as append-only events.** Rejected on write volume against
zero read value for the history, as above. Recorded rather than dismissed because it is the
choice most consistent with the platform's event-sourced default, and departing from that
default deserves a stated reason.
