---
node_id: close-handoff
aliases: ["close-handoff"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/close-handoff.ts
kind: handler
layer: front-door
depends_on:
  - services/runtime/src/features/front-door/close-flow.ts
  - services/runtime/src/features/front-door/linked-review.ts
  - services/runtime/src/features/tasks/service.ts
risk: medium
code_sha: e2cefee8a700bfeb0f0f7f24c74f74f92fd4b865
last_verified: 2026-06-14
tags: [front-door, close-handoff, lifecycle]
---

# close-handoff.ts
## Summary
Builds the Runtime “close handoff” payload by combining task state, review verdict context, and close-transition readiness.

## Responsibilities
- Provide a single, typed composition boundary that maps Runtime task + close-transition info into the `front_door_action=close_handoff_of` response contract.
- Ensure evidence coverage for the task’s declared required evidence is computed and surfaced without mutating task or close-transition state.
- Normalize close-transition fields into explicit `close_ready`, `close_transition_state`, `close_ready_reason`, and `missing_close_requirements` so downstream clients can gate workflow progress.

## Edges
- Depends on / used by:
  - [[close-flow.ts]]
  - [[linked-review.ts]]
  - [[tasks]]

## Decisions
- Uses the latest available review verdict for the task to populate `latest_review_verdict` (or `null` when absent), keeping the close handoff payload review-context aware.

## Risk / gotchas
- If `task.requiredEvidence` and `task.evidence` diverge in shape/semantics, `evidence_coverage` may mislead close-gating consumers; the service relies on consistent upstream evidence modeling.
- Close-transition readiness is derived from `prepareCloseTransition` output; changes to that contract (e.g., `ready_for_close` truthiness or missing-requirements fields) can flip `close_transition_state` between `ready` and `blocked`.
- Field normalization prefers explicit string values from `close.*_reason`/`close_transition_state`; any upstream type/shape changes can force fallback messages.

## Open the real code when
- You need to understand the exact response schema expected by the front-door client for `close_handoff_of` (field names, nullability, and gating semantics).
- You need to verify how close-transition readiness and “missing close requirements” are computed inside `prepareCloseTransition`.
- You need to confirm how `latestReviewVerdictForTask` selects verdict content/evidence for tasks that may have multiple review events.
