# ADR 0019 - Explicit Project Scoping for Front-Door Task Creation

- **Status**: Accepted
- **Date**: 2026-05-04
- **Supersedes**: none

## Context

Datacore is a multi-project substrate by design. The Runtime task
projection is partitioned by project, the Coordinator polls Runtime by
project scope, and the Gateway preserves project context in governance
events. Project is a first-class boundary, not an implementation detail.

Historically, Runtime carried a service-level `defaultProject` setting and
some Local Edition entrypoints wrote `DATACORE_DEFAULT_PROJECT` or
`DATACORE_RUNTIME_PROJECT`. That allowed an unscoped front-door write to
land in a repo-owned or install-owned namespace without an explicit user,
operator, or process decision.

The failure mode is dangerous because it looks successful. A user can start
work believing they are operating in project `ai-team`, while Runtime stores
the task under a hidden fallback such as `local` or `default`. Later reads
against the intended project return an empty queue, and the system has no
clear signal that the original write crossed the wrong boundary.

ADR 0010 (deploy topology) makes project a structural boundary. ADR 0009
(audit event vocabulary) treats project as a tenancy field on every event.
This ADR closes the remaining gap: active Runtime, Coordinator, client, and
operator surfaces must not invent a work project.

## Decision

The work project is a per-request, per-task, or per-process boundary value.
Product code must not provide a silent fallback for it.

Runtime no longer has an active `defaultProject` config field. Runtime
services, event envelopes, task leases, search/read helpers, and write paths
must receive project or project scope from the caller boundary. Missing
project context fails closed through schema validation, request validation,
or the relevant process/config guard.

The front-door write surface requires `project` for events that create or
transition task state. This includes:

- `start_task`
- `update_task`
- `task_complete`
- `task_block`
- `task_fail`
- `request_rework`
- `send_to_review`
- `record_review_verdict`

Read/list surfaces may accept an explicit project scope from the caller, but
Runtime must not synthesize one. A caller that wants a global or multi-project
view must ask for that scope explicitly through the supported contract.

Coordinator's configured project value is named
`DATACORE_COORDINATOR_PROJECT_SCOPE`. It is only the Coordinator's list/poll
scope. It is not a default work project, and it cannot satisfy Runtime client
write calls. Coordinator rejects the obsolete `DATACORE_RUNTIME_PROJECT`
setting so legacy config cannot be mistaken for a current boundary.

Runtime client constructors use `projectScope` only for list/poll methods.
Client methods that write task, lease, event, review, or team-state data must
receive an explicit per-call `project`.

Local Edition, proof, status, memory capture, import, and migration commands
must use boundary-specific project variables or arguments. Migration/import
tools may expose an operator-selected `--import-project` because that value is
the migration boundary for legacy data, not Runtime service config.

## Why this shape

### Chosen because

- The write surface is the only place where a project boundary can be
  honestly enforced. Every read can be retried with a different scope; a
  write that silently lands in the wrong project is durable state.
- Removing Runtime `defaultProject` prevents the same fallback from being
  reintroduced through constructors, helper functions, envelopes, or read
  paths after MCP validation is hardened.
- Splitting Coordinator `projectScope` from work `project` makes service
  polling semantics explicit and prevents the Coordinator from becoming a
  hidden project selector for worker writes.
- Boundary-specific command variables make operator intent auditable. A
  status check project, memory capture project, proof project, and import
  project are different process decisions and should be named that way.

### Rejected now

- **Keep Runtime `defaultProject` for read fallbacks.** Rejected. Even a
  read-only fallback makes Runtime appear to own a project namespace and
  creates pressure to reuse the value for writes later.
- **Use Coordinator service scope as a default work project.** Rejected.
  `DATACORE_COORDINATOR_PROJECT_SCOPE` is only list/poll scope. Task and
  event writes must carry their own project.
- **Keep legacy `DATACORE_RUNTIME_PROJECT` as an alias.** Rejected. Aliases
  blur the boundary during upgrades. Active services should reject the legacy
  name and force operators to choose the correct boundary-specific setting.
- **Install a repo-chosen or product-chosen project.** Rejected. Install and
  bootstrap may generate secrets and tokens, but work project/workspace/
  identity/topology values belong to the operator, door keeper, authenticated
  process, or request.

## Consequences

### Positive

- Silent project bucketing becomes a fail-loud validation/configuration
  error.
- Multi-project deployments behave as the architecture promises because
  project context is explicit at the boundary where state is created.
- Runtime, Coordinator, and runtime-client APIs now communicate the same
  semantics: service scope is not work project selection.
- Upgrade cleanup is safer because legacy project defaults are removed or
  rejected instead of translated into another active fallback.

### Negative

- **Breaking change for existing clients.** Any client or front-door tool that
  writes task state without `project` must be updated.
- **More explicit operator configuration.** Status, proof, import, memory, and
  worker commands need boundary-specific project values instead of inheriting
  a Runtime default.
- **Release bump required.** The behavior change affects active contracts and
  Runtime/client semantics, so it ships with a Runtime patch release and
  release notes.

## Review triggers

Revisit this ADR if:

- A multi-tenant requirement emerges where project is set by identity claims
  rather than by client/process input. In that scenario, enforcement moves to
  identity resolution, but the resolved project still must be explicit
  boundary data rather than a Runtime fallback.
- A supported workflow needs cross-project reads by default. The correct
  response is a named read scope in the contract, not a hidden project
  fallback.
- Upgrade data shows a legacy command cannot reasonably provide its project
  boundary. That command should grow an explicit argument or env var, not use
  Runtime service config.

## Implementation notes (informative, not normative)

The accepted implementation removes Runtime's active `defaultProject` config
path, removes default-project constructor and helper parameters, updates
`buildEnvelope` to accept only payload/options, renames Coordinator config to
`DATACORE_COORDINATOR_PROJECT_SCOPE`, rejects legacy
`DATACORE_RUNTIME_PROJECT`, and splits runtime-client constructor
`projectScope` from per-call write `project`.

Historical release notes and archive docs may still mention
`DATACORE_RUNTIME_PROJECT`, `DATACORE_DEFAULT_PROJECT`, or `defaultProject`
when describing older behavior. Active product, operator, and client surfaces
must not rely on those names as current configuration.
