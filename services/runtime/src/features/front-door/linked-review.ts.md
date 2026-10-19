---
node_id: linked-review
aliases: ["linked-review"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/linked-review.ts
kind: helper
layer: front-door
depends_on:
  - packages/lifecycle-vocabulary
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/tasks/types.ts
risk: low
code_sha: a7434b2ae8e46d92c648919069a078f8e1c31d99
last_verified: 2026-06-14
tags:
  - front-door
  - linked-review
---

# linked-review.ts
## Summary
Provides front-door helpers for retrieving the most relevant linked review verdict and determining whether a linked review is still active.

## Responsibilities
- Given a task and a `TasksService`, determine the latest review task that is linked to the task via `reviewFor`, under the constraint that the input task is in `implementation`/`rework` and has `completed` status.
- Expose a compact `LinkedReviewState` that includes the task’s own `latestReviewVerdict` when present, otherwise augments it with the linked review task (if any).
- Provide convenience accessors to retrieve `latestReviewVerdict` and to check whether a linked review task is currently active (non-terminal status).

## Edges
- Uses [[tasks]].
- Uses [[tasks]].

## Decisions
- Treats `TASK_STATUS.completed` and `TASK_STATUS.failed` as terminal for determining whether a linked review task is active.
- Only attempts to resolve a linked review task when the input task is in `TASK_PHASE.implementation` or `TASK_PHASE.rework` and the input task is `TASK_STATUS.completed`.

## Risk / gotchas
- If the task linking convention changes (e.g., the `reviewFor` field or review-phase semantics), callers may see missing verdicts or stale “active” detection.
- The “latest” linked review selection depends on `updatedAt` ordering semantics from `TasksService.listTasks` results.

## Open the real code when
- You need to change the linking criteria (phase/status gating or `reviewFor` relation).
- You need to change how “latest” is selected (ordering by `updatedAt`).
- You need to change terminal status handling for active-review detection.
