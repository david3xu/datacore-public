---
node_id: start-lifecycle-work
aliases: ["start-lifecycle-work"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/start-lifecycle-work.ts
kind: flow
layer: front-door
depends_on:
  - packages/lifecycle-vocabulary
  - services/runtime/src/features/front-door/ledger-tasks.ts
  - services/runtime/src/features/memory/handlers.ts
  - services/runtime/src/features/memory/service.ts
  - services/runtime/src/features/tasks/serializers.ts
  - services/runtime/src/platform/errors/index.ts
  - services/runtime/src/platform/identity/index.ts
risk: medium
code_sha: 9d0910308e3ee29000af106b3f6103bc60abb1ef
last_verified: 2026-06-15
tags: [front-door, lifecycle, bootstrap]
---

# start-lifecycle-work.ts
## Summary
The one-shot lifecycle bootstrap behind the `start_lifecycle_work` MCP tool: it composes a planning-ledger create plus create-task-from-ledger into a single front-door call, collapsing the first steps of the auto-workflow into one round-trip without adding a new state model.

## Responsibilities
- Validate that description, source, and an explicit project are present, failing with a 422 otherwise.
- Append a `ledger_create` event with one open implementation item, then delegate to the ledger-tasks service to create the implementation task, link it to the ledger, and surface team state.
- Record the reviewer hint as a context annotation on the implementation task (it does not pre-spawn a review task) and mint deterministic ledger/task ids when not supplied.

## Edges
- Depends on the memory service ([[memory]]) for the ledger event, the ledger-tasks service ([[ledger-tasks.ts]]) for task creation/linking, the tasks serializers ([[serializers]]), and the lifecycle vocabulary ([[lifecycle-vocabulary]]).

## Decisions
- Ownership boundary (A3): the implementation task is created here; the review task is not — a later `send_to_review` remains the point of review-task creation.
- Project is required and explicit; there is no default-project fallback (ADR 0019).

## Risk / gotchas
- The composition mirrors the auto-workflow proof steps 1-3 exactly; if those primitives change shape, this bootstrap must move with them.

## Open the real code when
- You need the exact composition sequence, the id-minting scheme, or the response-mode shaping.
