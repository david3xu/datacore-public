---
node_id: review-flow
aliases: ["review-flow"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/review-flow.ts
kind: flow
layer: front-door
depends_on:
  - services/runtime/src/features/front-door/actions.ts
  - services/runtime/src/features/front-door/next-action.ts
  - services/runtime/src/features/front-door/review-handoff.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/platform/identity/index.ts
risk: medium
code_sha: 7860bd3a824564ac4d26b75c870d44bab605b7a7
last_verified: 2026-06-14
tags:
  - front-door
  - review
---

# review-flow
## Summary
Orchestrates Runtime's transition from task execution onto review work by evaluating whether the task is already in a review-ready context and invoking the send-to-review action when needed.
## Responsibilities
- Validates requested reviewer matches Runtime's recommendation before changing routing.
- Determines whether the current lifecycle phase or next action already indicates review and reuses existing handoff data when available.
- Authorizes a new review handoff (via `sendToReview`) only when the workflow is explicitly ready and surfaces the resulting review task state.
## Edges
- Depends on [[next-action.ts]] for the recommended action state and blocker summaries.
- Delegates review handoff retrieval to [[review-handoff.ts]] so that the workflow can rehydrate existing review contexts.
- Calls [[actions.ts]] to trigger the `send_to_review` action that creates the review task and captures the identity trace.
- Reads task metadata through [[tasks]], preserving project-scoped continuity.
## Decisions
- Runtime lifecycle model keeps review phases separate; this flow enforces Phase 3 review context reuse before issuing a new handoff (see the lifecycle phase contract in `docs/software-development-lifecycle-target.md`).
## Risk / gotchas
- Changes here can reroute review assignments unexpectedly, so mismatched reviewer IDs or incorrect next-action checks can deadlock a task in review prep.
- Mistakes in the send-to-review delegation risk creating extra review tasks or invalid handoff data, which breaks the evaluator's expectation of a single review record per handoff.
## Open the real code when
- You need to confirm how review-readiness is inferred from `nextAction` responses.
- You must verify how the flow reuses existing review handoff data before contacting external automations.
- You are troubleshooting why `send_to_review` is not triggered despite the task being in the expected phase.
