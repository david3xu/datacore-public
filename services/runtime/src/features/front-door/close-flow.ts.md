---
node_id: close-flow
aliases: ["close-flow"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/close-flow.ts
kind: flow
layer: front-door
depends_on:
  - services/runtime/src/features/front-door/linked-review.ts
  - services/runtime/src/features/front-door/next-action.ts
  - services/runtime/src/features/tasks/service.ts
risk: low
code_sha: 156099a375383cb25534b02fed49ec6c7f483965
last_verified: 2026-06-15
tags: [front-door, close, readiness]
---

# close-flow.ts
## Summary
Builds the front-door `prepare_close_transition` view: it decides whether a task can move to close and, if not, which close-phase requirements are still missing — without performing the close itself.

## Responsibilities
- Short-circuit when the task is already completed (and not pending an approved verdict), reporting a non-actionable completed state.
- Map lifecycle-readiness blocker categories to human-readable missing close requirements (required evidence, linked lesson, review verdict, resolved rework, blocked-task resolution).
- Report `ready_for_close` only when there are no missing requirements, the recommended action is `close_task`, and there is no workflow-failure summary.

## Edges
- Depends on the tasks service ([[tasks]]) for the task record, the next-action projection ([[next-action.ts]]) for readiness, and the linked-review helper ([[linked-review.ts]]) for the latest verdict.

## Decisions
- Close readiness is derived purely from the lifecycle-readiness blockers and the recommended action; this surface never mutates task state.

## Risk / gotchas
- The blocker-category to requirement mapping is hardcoded here; new blocker categories in lifecycle-vocabulary won't surface as close requirements until added.

## Open the real code when
- You need the blocker-category to requirement mapping or the exact ready/blocked envelope.
