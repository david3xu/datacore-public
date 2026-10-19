---
node_id: ledger-tasks
aliases: ["ledger-tasks"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/ledger-tasks.ts
kind: handler
layer: front-door
depends_on:
  - packages/lifecycle-vocabulary
  - services/runtime/src/features/memory/handlers.ts
  - services/runtime/src/features/memory/service.ts
  - services/runtime/src/features/planning-ledgers/service.ts
  - services/runtime/src/features/tasks/serializers.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/workers/service.ts
  - services/runtime/src/platform/errors/index.ts
  - services/runtime/src/platform/events/envelope.ts
  - services/runtime/src/platform/identity/index.ts
risk: medium
code_sha: ecab268adf5addb9126022324a9fafd1f34c23ae
last_verified: 2026-06-14
tags: [front-door, planning-ledger, task-creation, ledger-link]
---

# ledger-tasks.ts
## Summary
Creates a new Runtime task from an open planning-ledger item while recording a corresponding ledger-link memory event.

## Responsibilities
- Validate caller-supplied task creation parameters (notably `phase` and `ledger_link_type`) before any Runtime mutation.
- Ensure the planning-ledger item is present and `open` before starting a Runtime task.
- Build the task `EventContext` with correct schema constraints, including the presence/absence semantics of `required_evidence` and metadata placement for `reviewer_hint`.
- Start the Runtime task and append a ledger-link event, then return the new task envelope plus an API-shaped task-team snapshot.

## Edges
- Depends on / used by:
  - [[planning-ledgers]]
  - [[tasks]]
  - [[memory]]
  - [[tasks]]
  - [[workers]]

## Decisions
- Uses the `tasks-service` context contract for required evidence semantics:
  - `required_evidence` is authored only when the caller includes `requiredEvidence` (including an explicit empty array opt-out).
  - When omitted, upstream discipline (task-start preparation) may apply implementation defaults.

## Risk / gotchas
- `requiredEvidence` presence vs `[]` value is contract-sensitive; incorrect handling can re-trigger implementation default required evidence.
- `reviewerHint` must be written under task context metadata (`reviewer_hint`), because the schema rejects top-level `reviewer_hint`.
- `ledger_link_type` must be constrained to `task` vs `rework_task`; invalid combinations should fail early with a configuration error.

## Open the real code when
- You need to verify schema-level constraints of `EventContext` (especially `required_evidence` and `metadata.reviewer_hint`).
- You need to confirm error codes / HTTP statuses for planning-ledger item presence vs status mismatches.
- You need to validate the envelope contracts returned by `tasksService.startTask` and `memoryService.appendEvent`.
