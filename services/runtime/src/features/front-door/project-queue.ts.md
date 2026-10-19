---
node_id: project-queue
aliases: ["project-queue"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/project-queue.ts
kind: helper
layer: front-door
depends_on:
  - packages/lifecycle-vocabulary
  - services/runtime/src/features/front-door/next-action.ts
  - services/runtime/src/features/front-door/routing-explanations.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/tasks/types.ts
risk: medium
code_sha: 55b6ec058dd8d859819d25d02f548d581576d020
last_verified: 2026-06-14
tags: [front-door, project-queue, queue-summary]
---

# project-queue.ts
## Summary
Builds the Front Door project workflow queue by correlating active tasks with next-action recommendations, routing explanations, and lifecycle-ready gatekeepers so dashboards and operators see accurate readiness buckets.

## Responsibilities
- Finds all active tasks for an optional project scope, enriches each with the next-action recommendation plus routing explanation, and groups them into blocked, runnable, review-ready/pending, close-ready, and lifecycle-specific buckets.
- Ensures review tasks that mention `reviewFor` only surface as review-ready when the referenced implementation task is completed and has satisfied every declared `requiredEvidence`, otherwise captures the pending reason and implementation state for downstream UI hints.
- Offers project-level counts plus detailed lists that front-door consumers can trust for workflow routing, while caching implementation lookups to keep repeated review gating calls efficient.

## Edges
- Depends on [[next-action.ts]] for the recommended action payloads and failure summaries, and on [[routing-explanations.ts]] for route blocker context.
- Depends on the [[tasks]] service and types helpers to fetch tasks and to inspect implementation-evidence metadata.
- Emits summarized queues that [[project-next-work.ts]] and dashboard views consume so they can surface the most accurate, gated status for each task bucket.

## Decisions
- Centralizing queue buckets and review gating here keeps dashboards consistent with the `FrontDoorNextActionService` recommendation rules and prevents runtime views from duplicating the gating logic.
- Review tasks are gated by completion + evidence satisfaction rather than just action recommendations so the system never advertises a structural review-ready state before the implementation can deliver evidence.

## Risk / gotchas
- Changing the bucket construction without coordinating downstream consumers can misalign UI labels (`blocked_tasks`, `review_ready_tasks`, `close_ready_tasks`) and break contracts visible to dashboards.
- Loosened review gating (e.g., ignoring evidence_missing) risks reviewers evaluating incomplete implementations, which triggered the workflow reliability step that motivated this service.
- The map-based cache only lasts for one `summarizeQueue` call; misusing the service outside the intended per-request lifetime could lead to redundant implementation fetches or stale gate state between calls.

## Open the real code when
- You need to add new queue buckets or change how tasks are classified between blocked, runnable, review-ready, and close-ready.
- You need to adjust the review gating rules (completion + evidence) or add diagnostics for why a review is blocked.
- You suspect failing `getTask` lookups or routing explanations are inflating blocked states and want to trace the service interactions.
