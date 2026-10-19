---
node_id: shape-task
aliases: ["shape-task"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/shape-task.ts
kind: handler
layer: front-door
depends_on:
  - packages/lifecycle-vocabulary
  - services/runtime/src/features/front-door/next-action.ts
  - services/runtime/src/features/front-door/review-handoff.ts
  - services/runtime/src/features/tasks/service.ts
risk: medium
code_sha: 62865f250edc322d1e4d956ff940d7e746c01154
last_verified: 2026-06-14
tags: [front-door, lifecycle, readiness]
---

# shape-task.ts
## Summary
Shapes a Runtime task into the execution-readiness snapshot that front doors need to decide whether a task is unblockable and what context updates remain before waking a worker.

## Responsibilities
- Expose a canonical readiness record that blends `tasksService` state, `nextAction` lifecycle/readiness payloads, and optional review handoff data so front doors can judge `shape_ready` without rederiving the rules.
- Surface missing lifecycle readiness requirements by mapping canonical blocker categories to concise guidance (workspace intent, decision/lesson links, review verdicts, required evidence) rather than re-evaluating blockers downstream.
- Recommend context additions (workspace intent metadata, dependencies, required evidence, review handoff) when the task is in the implementation phase, keeping front-door hints aligned with Runtime defaults from `lifecycle-vocabulary`.
- Include the latest review handoff payload in the shape when the task is in review/rework so that close/rework transitions can see review-context details next to the execution snapshot.
- Provide a `recommended_next_action` snapshot and `workflow_failure_summary` passthrough so higher-level flows can gate actions on the exact Lifecycle recommendation the shape read returned.

## Edges
- Depends on the Runtime task API ([[tasks]]) for the authoritative snapshot of the task record.
- Depends on the front-door next-action projection ([[next-action.ts]]) for lifecycle readiness, recommended actions, and `workflow_failure_summary` content.
- Depends on the review-handoff helper ([[review-handoff.ts]]) to include linked review content only when review/rework context exists.

## Decisions
- Lifecycle readiness guidance is driven by the solver defined in `TASK_LIFECYCLE_BLOCKER_CATEGORY` so blocker identifiers stay centralized in `lifecycle-vocabulary`.
- Required evidence defaults (`IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE`) apply automatically for implementation-phase tasks with no explicit entries to keep front-door hints consistent with Runtime gating.
- Review handoff data is fetched only when the task is `phase === "review"` or tied to a `reviewFor`/`reworkOf` chain, avoiding unnecessary downstream fetches for other states.

## Risk / gotchas
- If the blocker-category enums or phase semantics drift without aligning this shape, missing-readiness messaging can become stale and front doors will misreport unblockable status.
- The front door relies on the shape’s view of `shape_ready`, `recommended_next_action`, and required-evidence defaults; changing how those are computed can silently shift gating decisions without raising errors.
- Review-handoff inclusion depends on the same predicate used here; modifying it without coordinating review flows risks omitting necessary `review_handoff` context during review/rework resolution.

## Open the real code when
- You need the exact blocker-to-message mapping (workspace intent requirements, forbidden paths, evidence, review verdict, lesson capture) that the shape exposes.
- You need to confirm the precise conditions under which `suggested_context_additions` or `suggested_required_evidence` are added for implementation-phase tasks.
- You need to inspect how review handoff data is attached when the task flows through review/rework so API consumers can rely on `review_handoff` being present.
