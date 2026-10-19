---
node_id: rework-flow
aliases: ["rework-flow"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/rework-flow.ts
kind: flow
layer: front-door
depends_on:
  - services/runtime/src/features/front-door/execution-flow.ts
  - services/runtime/src/features/front-door/review-handoff.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/platform/identity/index.ts
risk: medium
code_sha: 229ac09714f048f77b958c5f3c958a166eb5fb05
last_verified: 2026-06-15
tags: [front-door, rework, execution]
---

# rework-flow.ts
## Summary
Resumes an active rework loop: it confirms a task is genuinely in rework (rework-of, a rework-requested verdict, or blocked) and then reuses the execution-transition flow to prepare the worker wake, rather than introducing a separate rework path.

## Responsibilities
- Detect active rework from the task's `reworkOf`, the latest review verdict (`rework_requested`), or a blocked status; otherwise return a blocked envelope explaining there is no active rework to resume.
- When active, delegate to the execution-transition flow and surface its recommendation, marking `rework_ready` only when execution is unblocked and the recommended action is `wake_worker`.

## Edges
- Depends on the tasks service ([[tasks]]), the review-handoff service ([[review-handoff.ts]]) for verdict context, and the execution-flow service ([[execution-flow.ts]]) for the actual transition prep.

## Decisions
- Rework reuses the execution-transition flow — there is no second implementation of wake preparation, keeping one code path for advancing work.

## Risk / gotchas
- The rework-active predicate spans three independent signals; loosening any one risks resuming tasks that aren't actually in a rework loop.

## Open the real code when
- You need the rework-active predicate or the execution delegation shape.
