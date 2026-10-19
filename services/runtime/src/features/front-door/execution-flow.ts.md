---
node_id: execution-flow
aliases: ["execution-flow"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/execution-flow.ts
kind: flow
layer: front-door
depends_on:
  - services/runtime/src/features/front-door/action-helpers.ts
  - services/runtime/src/features/front-door/shape-task.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/platform/identity/index.ts
risk: low
code_sha: e5abab2e25177a17e4908d5b4e6405c8c22b414d
last_verified: 2026-06-14
tags: [front-door, execution, transition]
---

# execution-flow.ts
## Summary
Defines the front-door “execution transition preparation” flow that gates task progression on a shaped task state and a recommended next action.

## Responsibilities
- Provide a single entrypoint (`prepareExecutionTransition`) that returns a structured decision record for whether a task is currently unblockable or must remain blocked.
- Enforce the contract that continuation is attempted only when `shape.shape_ready === true` and the shaped recommendation resolves to the action name `"wake_worker"`.
- Normalize/defensively read the recommended action field from the shape snapshot into a string name with “non-empty string” semantics.

## Edges
- Depends on shaped task snapshots and task lookup inputs coming from:
  - [[tasks]]
  - [[shape-task.ts]]
  - [[action-helpers.ts]]

## Decisions
- Action gating decision: continuation is only allowed when the recommendation resolves to `"wake_worker"`.
- Defensive parsing decision: recommended action is read from either a raw string or an `{ action: string }` record, and treated as absent otherwise.

## Risk / gotchas
- If upstream shape snapshots change the recommended-action shape (e.g., different field name or nested structure), continuation may remain blocked even when the intent is to wake a worker.
- If downstream `continueTask` returns a shape not compatible with the returned contract, callers may mis-handle `continue_result`.
- Contract drift risk: the returned record includes `shape_snapshot` and `workflow_failure_summary`; callers may rely on presence/shape consistency.

## Open the real code when
- You need to validate the exact structure and semantics of `shape.recommended_next_action`, especially around accepted shapes (`string` vs `{ action: string }`).
- You need to confirm how `continueTask` consumes `requestedAssignedTo`, `source`, and `taskId` and what it returns inside `continue_result`.
- You need to confirm how `shapeTaskForExecution` populates `shape_ready` and `workflow_failure_summary` so that the “blocked vs not blocked” contract stays aligned.
