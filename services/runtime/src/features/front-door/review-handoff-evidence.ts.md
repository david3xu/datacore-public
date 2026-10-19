---
node_id: review-handoff-evidence
aliases: ["review-handoff-evidence"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/review-handoff-evidence.ts
kind: handler
layer: front-door
depends_on:
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/workers/service.ts
risk: low
code_sha: 88bd1903feaa948ffd5e1f8cc15d8dbea7f53278
last_verified: 2026-06-14
tags: [front-door, review-handoff-evidence, lifecycle]
---

# review-handoff-evidence.ts
## Summary
Surfaces the task and lifecycle readiness state that downstream tooling uses to decide whether a review handoff satisfies all required evidence and readiness blockers.
## Responsibilities
- Compute required-evidence coverage and reuse the lifecycle readiness view to report blockers and readiness signals without re-implementing lifecycle rules.
- Keep the response format consistent with the `front_door_action` contract so front-door clients can render blocking status, verdict history, and required evidence metadata without knowing the service internals.
- Present task identity, status, summary, and verdict history alongside the evidence breakdown so review team tooling can link what changed with what is required to hand off to reviewers.
## Edges
- Reads `TasksService` for the canonical task record (phase, status, evidence, requiredEvidence, latestReviewVerdict). 
- Queries `WorkersService` via `getTaskTeamState` for lifecycle readiness/blockers that describe why a review is held.
## Decisions
- Relies on the existing lifecycle evidence contracts that gate review transitions (required evidence lists and lifecycle readiness summaries). No additional ad-hoc rules are introduced beyond what `tasks` already enforces.
## Risk / gotchas
- Changing the payload fields or labels (especially `front_door_action` or the nested readiness/evidence structure) breaks the client contracts that rely on this shape to detect blockers and to drive review handoffs.
- Omitting lifecycle readiness blockers, missing evidence, or verdict history removes the signals required for the review proof flow, making it impossible to prove that all required evidence is satisfied before dispatching review.
## Open the real code when
- You need to evolve how coverage is calculated (e.g., include optional evidence sources or adjust the missing/satisfied categorization) or how the service determines `review_ready`.
- You must verify what fields (blockers, verdicts, evidence lists) front-door clients expect before changing the transport shape or `front_door_action` constant.
