---
node_id: workflow-failure
aliases: ["workflow-failure"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/workflow-failure.ts
kind: helper
layer: front-door
depends_on:
  - services/runtime/src/features/memory/service.ts
  - services/runtime/src/features/tasks/types.ts
  - services/runtime/src/platform/events/envelope.ts
risk: medium
code_sha: cf2e1075108be318bd52fd5715f21720e8acb269
last_verified: 2026-06-14
tags: [front-door, workflow, failure]
---

# workflow-failure.ts
## Summary
Synthesizes a front-door-friendly workflow failure summary from Task lifecycle blockers and Coordinator escalation rationale so higher layers can describe why work is stuck.

## Responsibilities
- Translate Runtime lifecycle blocker categories into categorized failure summaries that pair a `category`, actionable `nextStep`, ownership hint, and human-ready `summary`/`detail` payload for `next-action` consumers.
- Fallback to Coordinator-provided escalation context: query `coordination_escalated` events via `MemoryService`, normalize dispatch-rationale fields, and emit the same front-door failure contract when the runtime team state lacks lifecycle blockers.
- Surface remediation metadata and the originating event type when available so dashboards can explain both what is missing and which event triggered the block.

## Edges
- Depends on Runtime lifecycle blocker types from [[tasks]].
- Reads `coordination_escalated` events through `MemoryService` ([[memory]]).
- Carries `StoredEvent` data typed by [[platform]] to normalize Coordinator rationale fields.

## Decisions
- Front-door failure summaries stay category-driven (close_blocked, review_blocked, routing_blocked, etc.) so callers do not need to reason about raw lifecycle/blocker strings.
- Runtime lifecycle-readiness blockers win over Coordinator rationale; only when no lifecycle blockers map does the service inspect escalation events.

## Risk / gotchas
- Updating lifecycle blocker-to-summary mappings must stay in sync with the blocker metadata definitions (reason strings and categories), or summaries could cite wrong `nextStep` text.
- Coordinator escalation context must include both `dispatch_rationale_code` and `dispatch_rationale_detail`; otherwise the service returns `null`, leaving front-door clients without a visible failure reason.

## Open the real code when
- You need to add or refactor the mapping between lifecycle blockers and front-door failure categories/next steps.
- You need to change how Coordinator rationale payloads are normalized (including `remediation`/`sourceEventType`).
- You are debugging why the next-action surface sometimes omits a workflow failure summary despite a blocker being recorded.
