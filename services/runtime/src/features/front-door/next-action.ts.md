---
node_id: next-action
aliases: ["next-action"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/next-action.ts
kind: handler
layer: front-door
depends_on:
  - packages/lifecycle-vocabulary
  - services/runtime/src/features/front-door/linked-review.ts
  - services/runtime/src/features/front-door/workflow-failure.ts
  - services/runtime/src/features/tasks/serializers.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/tasks/types.ts
  - services/runtime/src/features/workers/service.ts
risk: medium
code_sha: 2c8aac1f557e2a67e0141a1084320f0e2a06be73
last_verified: 2026-06-14
tags: [front-door, next-action]
---

# next-action.ts
## Summary
Front Door API view builder for selecting the next lifecycle step and actor for a task.

## Responsibilities
- Accepts a `taskId` + optional `project` and produces a single API-ready view describing allowed/disallowed actions and the recommended next action/actor.
- Computes lifecycle readiness and wake readiness inputs from the Runtime task team state serializer, preserving opaque readiness payloads.
- Incorporates linked review state so that review verdict requirements and review handoff readiness can influence allowed actions and recommendations.
- Optionally includes a workflow failure summary when not in a terminal close state.

## Edges
- Depends on Runtime task/team serializers and types.
- Depends on linked review state helpers for task-scoped review readiness and verdict visibility.
- Depends on worker service wiring via `getTaskTeamState`.
- Depends on optional workflow failure summary generation.

## Decisions
- Uses lifecycle readiness readiness/blocker categories as the single source of truth for gating recommendations.
- Uses review handoff readiness + latest review verdict presence to choose between `send_to_review`, `record_review_verdict`, or close.

## Risk / gotchas
- If blocker category identifiers or lifecycle phase strings diverge from the values used elsewhere, recommendations and allowed/disallowed action lists can become inconsistent.
- The API output relies on opaque readiness payload shape from `toApiTaskTeamState.lifecycle_readiness` / `wake_readiness` casts.

## Open the real code when
- You need to change the mapping between lifecycle blocker categories and recommended actions.
- You need to adjust review handoff gating behavior (especially around latest verdict being `undefined` vs present).
- You need to change the API contract shape for `front_door_action` / `recommended_next_action` / `recommended_next_actor`.
