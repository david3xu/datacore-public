# ADR 0015 — Host Worker Bridge Is a Deploy Adapter, Not a Service Plane

- **Status**: Accepted
- **Date**: 2026-05-03
- **Supersedes**: none

## Context

Coordinator dispatches work through its generic `CliExecutor` profile
primitive. That primitive is intentionally deployment-mode-flexible:

- it can execute a command inside the Coordinator container
- it can invoke a host-side endpoint with `curl`
- it can later invoke `docker exec`, `ssh`, `kubectl exec`, or another
  command target without changing Coordinator's workflow model

The host worker bridge exists for the topology where worker CLIs must run
on the operator host rather than inside the Coordinator container. That
host topology is needed when the worker needs host-local credentials,
interactive login/session state, local filesystem access, or user-level
CLI configuration such as Codex/Copilot homes.

The bridge exposes `GET /health` and `POST /dispatch` and then launches
the selected host worker process. It is load-bearing, but it is not part
of the Runtime / Coordinator / Gateway service-plane model.

ADR 0014 also locks the language direction: maintained product logic uses
TypeScript-on-Bun plus thin Bash. Therefore the long-term bridge module
uses TypeScript for product logic and Bash only for lifecycle wrappers.

## Decision

The host worker bridge is a **deploy-mode adapter for Coordinator's
`CliExecutor`**, not a fourth or fifth Datacore service plane.

The bridge is promoted out of the root `scripts/` bag into a bounded
deploy adapter home:

```text
deploy/host-worker-bridge/
  README.md
  src/
    bridge.ts
  contracts/
    dispatch.request.json
    dispatch.response.json
    health.response.json
  tests/
    bridge.test.ts
  bin/
    start.sh
```

This directory is packaging for one deployment mode: "Coordinator runs in
a container or service process, but local worker CLIs run on the host."
It sits beside deploy topology assets such as `deploy/compose/` and
`deploy/local-edition/`; it does not sit under `services/` and does not
receive a compatibility-matrix service row.

## Boundaries

The bridge:

- accepts dispatch requests from a Coordinator executor profile
- validates the dispatch payload contract
- launches the appropriate host worker command
- reports bridge health/readiness for local operator diagnostics
- may write best-effort host worker presence when configured

The bridge does **not**:

- own lifecycle truth
- claim tasks
- replace Runtime task/team-state readiness
- become a Coordinator extension with private state
- call Gateway as a service peer
- become a supported AI-client front door
- define a new product service plane

Runtime remains the system of record. Coordinator remains the workflow
plane. The bridge is only an invocation adapter behind a Coordinator
executor profile.

## Contract

The deploy adapter owns its local HTTP contract artifacts:

- `GET /health` returns bridge health/readiness information
- `POST /dispatch` accepts the dispatch request that identifies task,
  project, assignee, summary, task type, and optional session metadata
- `POST /dispatch` returns an acceptance/failure response that lets the
  Coordinator-side wrapper decide whether to mark the task `in_progress`
  or fail visibly

Schema changes should update bridge-local contract artifacts and Bun
tests in the same change.

## Lifecycle

The lifecycle shape is:

- Bash `bin/start.sh` starts the bridge from the host and performs health
  readiness checks
- Bash remains a thin process wrapper only
- TypeScript bridge code handles HTTP, validation, worker launch, and
  response shaping
- bridge-local Bun tests verify contracts and behavior

Local supervisors such as launchd may manage the host process, but that
is an operator deployment concern, not a new Datacore service plane.

## Consequences

### Positive

- The bridge has a clear home and owned contracts without polluting the
  service-plane model.
- Coordinator keeps one universal dispatch primitive: `CliExecutor`.
- Host-worker topology remains optional and removable.
- A future Kubernetes/container-worker topology can add a different deploy
  adapter without implying every adapter is a service.
- The bridge migration aligns with ADR 0014: TypeScript-on-Bun product
  logic plus thin Bash lifecycle wrappers.

### Negative

- The host bridge remains an extra deploy-mode adapter that operators must
  start only for host-worker topologies.
- Host-worker topologies require Bun on the operator host.
- Coordinator executor profiles still need explicit configuration to point
  at this adapter.

## Not Decided Here

This ADR does not decide:

- whether every worker topology should eventually be containerized
- whether future deploy adapters should exist for Kubernetes, SSH, or other
  remote execution modes
- the full product lifecycle front-door workflow
- Runtime task lifecycle semantics

## Review Triggers

Revisit this ADR if:

- the bridge starts owning task lifecycle or review state
- the bridge becomes mandatory in all deployment topologies
- host-worker dispatch needs a durable queue or independent scheduling
  semantics
- the adapter contract must become public API rather than deploy-local API
