---
node_id: briefing
aliases: ["briefing"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/briefing.ts
kind: service
layer: front-door
depends_on:
  - packages/platform-contracts
  - services/runtime/src/features/facts/service.ts
  - services/runtime/src/features/memory/access-patterns.ts
  - services/runtime/src/features/tasks/serializers.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/workers/service.ts
  - services/runtime/src/platform/contracts/bounds.ts
  - services/runtime/src/platform/contracts/token-estimate.ts
  - services/runtime/src/platform/errors/index.ts
risk: medium
code_sha: 8803eef9b288414ee6c7762cc4ccf9c25f55b57d
last_verified: 2026-06-15
tags: [front-door, briefing, role-guidance]
---

# briefing.ts
## Summary
Assembles the front-door operator briefing — active tasks by phase, blockers, next steps, recent decisions and lessons, the product-owned worker catalog and role guidance, and per-task team states — as the single situational snapshot for the human/operator front door, optionally fitted to a token budget.

## Responsibilities
- Run the tasks, decisions, lessons, and workers reads in parallel, group tasks by phase, and derive blockers and next-step hints from each task's team state.
- Serve role guidance (assignment patterns, worker catalog, memory access patterns) as the canonical worker-selection table for front-door AIs.
- Honor a token budget by dropping layers in cost-descending order (worker catalog, lessons, decisions, worker detail, team states) while never dropping essential navigation.
- Expose `cache_hints` naming the response fields that stay stable across calls for prompt-cache reuse.

## Edges
- Depends on the tasks ([[tasks]]), facts ([[facts]]), and workers ([[workers]]) services, the memory access patterns ([[access-patterns]]), the platform briefing bounds and token estimator, and the product AI worker catalog ([[platform-contracts]]).

## Decisions
- Role guidance is the single source of truth for worker selection — front-door surfaces must not fall back to private repo notes.
- Project is an explicit per-request boundary (ADR 0019): the briefing requires `project` and fails closed when it is omitted; it never synthesizes a default project. A cross-project view must pass `project="*"`.

## Risk / gotchas
- This is a large composite read spanning tasks, facts, and workers; the token-budget drop order is the only thing protecting response size.

## Open the real code when
- You need the token-budget drop order, the blocker/next-step derivation, or the cache-hints contract.
