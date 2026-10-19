---
node_id: project-next-work
aliases: ["project-next-work"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/project-next-work.ts
kind: helper
layer: front-door
depends_on:
  - services/runtime/src/features/front-door/project-queue.ts
risk: low
code_sha: a6d1b418a3da6cb2105a62d8b1033359b387c128
last_verified: 2026-06-14
tags: [front-door, project-next-work, queue-summary]
---

# project-next-work.ts
## Summary
Builds a “next work” recommendation payload for the Front Door project queue, ranking tasks by readiness buckets.

## Responsibilities
- Accepts optional project scope (`project`) and an optional task upper bound (`taskLimit`).
- Delegates queue summarization to `FrontDoorProjectQueueService` and normalizes its response into stable output shapes.
- Produces a single payload containing: blocked counts, a `front_door_action` identifier, scoped project name, ranked `recommended_tasks`, and the original `visible_queue`.

## Edges
- Depends on [[project-queue.ts]] for queue summarization inputs/outputs.

## Decisions
- Ranking buckets are ordered as `review-ready` → `runnable` → `close-ready` to bias next actions toward review and then execution and then closure readiness.

## Risk / gotchas
- This node assumes `queue.*_tasks` fields are arrays; non-array values become empty lists, which can mask upstream contract drift.
- Output fields like `recommended_tasks[*].status` default to `unknown' and `summary` default to empty strings when the upstream record is missing those keys or types differ.

## Open the real code when
- You need to change how task ranking buckets map to upstream queue fields (`review_ready_tasks`, `runnable_tasks`, `close_ready_tasks`).
- You need to adjust output contract keys consumed by Front Door actions (e.g., `front_door_action`, `recommended_tasks`, `blocked_summary`, `visible_queue`).
- You suspect upstream schema drift in `project-queue` and want to trace the normalization rules.
