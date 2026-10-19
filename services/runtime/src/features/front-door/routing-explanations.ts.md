---
node_id: routing-explanations
aliases: ["routing-explanations"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/routing-explanations.ts
kind: helper
layer: front-door
depends_on:
  - services/runtime/src/features/memory/service.ts
risk: low
code_sha: 2fed3f489072874bc83bfe904113c711895444b0
last_verified: 2026-06-14
tags: [front-door, routing, explanations]
---

# routing-explanations.ts
## Summary
Keeps the queue/routing surfaces honest by turning the latest coordination
escalation for a task into a concise rationale summary that front-door
clients can inspect without replaying Runtime's routing heuristics.
## Responsibilities
- Fetches the most recent `coordination_escalated` event for a task and
  validates that it contains a documented dispatch rationale before exposing
  the normalized rationale pieces (code, detail, optional remediation,
  agent/phase/type metadata, and source/timestamp) to callers.
- Acts as the trusted contract layer between the Memory event store and
  higher-level routing APIs so they do not need to understand event fields
  or filtering safeguards.
## Edges
- Depends on the MemoryService event list contract ([[memory]]) to pull coordination escalation events for the requested project/task.
- Consumed by [[project-queue.ts]] (and any future routing dashboards) to append route explanation context to blocked or review-pending tasks.
## Decisions
- Architecture keeps routing explanations derived from coordination escalations rather than duplicating decision logic inside the queue, so the front-door summary surface always reflects what actually triggered the escalation.
## Risk / gotchas
- If the `coordination_escalated` context schema evolves (e.g., renamed rationale keys), exposed data will silently drop unless MemoryService callers adjust the normalization.
- The service only returns a response when both `dispatch_rationale_code` and `dispatch_rationale_detail` exist; changes that make those keys optional require coordination to avoid hiding explanations.
## Open the real code when
- You need to add new rationale metadata to the route explanation contract.
- You want to understand which Memory event fields gate the presence of remediation, target agent, phase, or task-type hints.
- You are investigating why a task lacks a route explanation even though an escalation event exists.
