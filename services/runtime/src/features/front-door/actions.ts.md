---
node_id: actions
aliases: ["actions"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/actions.ts
kind: handler
layer: front-door
depends_on:
  - packages/lifecycle-vocabulary
  - services/runtime/src/features/front-door/executor-capability-projection.ts
  - services/runtime/src/features/front-door/worker-launcher-preflight.ts
  - services/runtime/src/features/tasks/serializers.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/tasks/types.ts
  - services/runtime/src/features/workers/service.ts
  - services/runtime/src/platform/errors/index.ts
  - services/runtime/src/platform/identity/index.ts
risk: medium
code_sha: 5b21a58d0785073922808659aa486ec2a67084bb
last_verified: 2026-06-15
tags: [front-door, actions, review, wake]
---

# actions.ts
## Summary
The front-door task-action surface: send-to-review, wake-worker, request-rework, and health. It turns operator intent into Runtime task-action requests, review-task seeding, and dispatch preflight, with optional per-project worker-launcher gating.

## Responsibilities
- `sendToReview` enforces review-handoff readiness (implementation/rework, completed, lifecycle-ready), records the review action, and ensures exactly one active review task exists — creating one or assigning a reviewer — resolving the reviewer from the request or the task's `reviewer_hint`.
- `wakeWorker` issues a continue or delegate action, reads team state, runs the executor-capability dispatch preflight, and attaches the worker-launcher preflight when the project is gated.
- `requestRework` records a `rework_requested` verdict and returns both the review and reviewed task team states.
- `healthOf` returns the task team state for a task.

## Edges
- Depends on the tasks service, types, and serializers ([[tasks]]) and the workers service ([[workers]]).
- Uses the executor-capability projection ([[executor-capability-projection.ts]]) for dispatch preflight and the worker-launcher preflight ([[worker-launcher-preflight.ts]]) for gated projects.

## Decisions
- Reviewer hint is read from `context.metadata.reviewer_hint` with a legacy top-level fallback (schema-compliance migration), newest event first.
- Review-task ids derive deterministically from the implementation task id; terminal review tasks (completed/failed) do not block seeding a fresh one.

## Risk / gotchas
- Review-handoff readiness is the only guard before a review action; weakening `isReviewHandoffReady` would let unready tasks into review.

## Open the real code when
- You need the readiness predicate, the review-task id derivation, or the exact action response envelopes.
