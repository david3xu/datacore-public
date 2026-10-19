# @datacore/worker-runtime

Shared worker-side Runtime write helpers for deploy wrappers and cutover tooling.

## Ownership

This package owns worker runtime update mechanics that are reusable outside
`@datacore/operator-diagnostics`:

- task lifecycle updates from payload files (`PATCH /api/v1/tasks/:task_id`)
- worker session event appends (`POST /api/v1/events`)
- host bridge fleet-state publication, task-status reads, and startup identity
  resolution
- thin CLI argument parsing and raw JSON HTTP helpers used by these entrypoints

## Entry points

- `@datacore/worker-runtime` — dispatch-intent, task-event, worker-session,
  fleet-state, task-status, identity-resolution, and Runtime update operations
  used by the host bridge and worker wrappers. The facade exports only the
  functions consumed by those callers.
- `@datacore/worker-runtime/handoff-orchestrator` — the hosted handoff worker
  and its HTTP health/metrics surface. The optional Local Edition integration
  and smoke project use the same handoff file readers and formatter.

The Coordinator image bundles the package root for worker shell wrappers.
Tests import implementation helpers directly from `src/`.
