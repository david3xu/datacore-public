---
node_id: action-helpers
aliases: ["action-helpers"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/action-helpers.ts
kind: helper
layer: front-door
depends_on:
  - services/runtime/src/features/front-door/actions.ts
  - services/runtime/src/features/front-door/next-action.ts
  - services/runtime/src/platform/identity/index.ts
risk: low
code_sha: 5e4851d4a13a2b9e6fe1f111d2ae6606c8f07aff
last_verified: 2026-06-15
tags: [front-door, helpers, wake]
---

# action-helpers.ts
## Summary
Front-door convenience helpers that compose the next-action projection with the actions service so an operator can explain why a task is blocked or continue it in a single call, without re-deriving lifecycle state.

## Responsibilities
- `explainTaskBlockers` returns a read-only view of the recommended next action/actor and the workflow-failure summary for a task.
- `continueTask` proceeds only when the recommended next action is `wake_worker`; otherwise it returns a blocked envelope carrying the recommendation's reason, and never forces a wake against lifecycle state.

## Edges
- Depends on the front-door next-action projection ([[next-action.ts]]) for the recommendation and on the actions service ([[actions.ts]]) for the actual `wakeWorker` call.
- Threads the authenticated identity ([[identity]]) through to the wake.

## Decisions
- Continuation is a thin guard over `wake_worker`: the next-action recommendation is the single source of truth for whether a task may continue.

## Risk / gotchas
- If the next-action recommendation contract changes shape, the `readAction` normalization here must move with it or continuation gating silently breaks.

## Open the real code when
- You need the exact blocked/continue envelope shapes or the `readAction` normalization.
