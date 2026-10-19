# Runtime Workflow Failure Summary Design

Last updated: 2026-05-09

## Purpose

This note sketches the next design step for `WF6`: a Runtime-owned,
front-door-readable workflow failure summary that uses the new `WF1`
next-action model plus the first `WF3` Coordinator dispatch-rationale
slice.

It is a design aid for the next slice, not an accepted ADR or a
replacement for `plan.md`.

## Why now

Two new pieces now exist in source:

- `WF1` gives the front door a task-scoped Runtime read model for:
  - recommended next actor
  - recommended next action
  - allowed actions
  - blocked/disallowed actions
- `WF3` gives Coordinator a first structured negative-path rationale
  layer in coordination audit evidence, including:
  - `wake_readiness_blocked`
  - `route_not_found`
  - `route_ambiguous`
  - `lifecycle_action_unroutable`
  - `executor_missing`
  - `dispatch_preflight_failed`
  - `retry_escalated`

Those two slices make it possible for Runtime to stop answering only
"is this blocked?" and start answering:

- what failed?
- which plane owns the failure?
- what should happen next?

## Goal

Add a Runtime-owned read surface that summarizes the current workflow
failure/blocker state for a task in boundary-aware language.

The user-facing outcome should be a single concise explanation such as:

- "Blocked by lifecycle readiness: decision/design linkage is missing."
- "Blocked by Coordinator routing: no executor profile matches the
  assigned worker."
- "Blocked by Coordinator preflight: worker Runtime target mismatch."
- "Blocked by review follow-through: explicit review verdict is still
  missing."
- "Blocked by close requirements: lesson capture is still missing."

## Design constraints

Any `WF6` implementation must preserve:

- Runtime remains the truth owner.
- Coordinator remains the source of dispatch/routing rationale.
- Runtime does not guess Coordinator internals from logs heuristically
  when structured evidence is already available.
- Front doors read Runtime summaries; they do not interpret raw
  Coordinator evidence on their own.
- Gateway failure categories can be added later, but `WF6` should not
  require Gateway changes to start.

## Proposed shape

## New Runtime read concept

Add a task-scoped Runtime read projection, likely adjacent to `WF1`,
that returns a normalized failure summary when one exists.

Candidate field:

- `workflow_failure_summary`

This field can either:

1. be added onto `front_door_next_action_of`, or
2. be introduced as a sibling task-scoped read and then folded into
   `front_door_next_action_of` later.

### Recommendation

Fold it into `front_door_next_action_of` once the first `WF6` slice
exists.

Reason:
- the front door is already asking that tool "what next?"
- a failure summary is part of answering that question honestly
- it avoids proliferating overlapping task-scoped read surfaces

## Candidate response shape

```json
{
  "owner": "runtime" | "coordinator" | "gateway" | "worker",
  "category": "lifecycle_blocked" | "routing_blocked" | "dispatch_preflight_failed" | "execution_failed" | "review_blocked" | "close_blocked" | "governance_blocked",
  "code": "missing_decision_readiness" | "route_not_found" | "worker_mcp_target_mismatch" | "missing_review_verdict" | "missing_lesson_capture",
  "summary": "Blocked by Coordinator routing: no executor profile matches the assigned worker.",
  "detail": "No executor profile matched task \"task-123\" in project \"demo\" for target agent \"worker-x\" in phase \"implementation\".",
  "next_step": "Change the assignee or add a matching executor profile.",
  "source_event_type": "coordination_escalated"
}
```

## First-slice mapping rules

The first `WF6` slice can stay narrow and deterministic.

### 1. Prefer Runtime lifecycle blockers when present

If `task_team_state.lifecycle_readiness.blockers[]` contains one of the
known Runtime categories, map directly:

- `missing_decision_readiness`
  - owner: `runtime`
  - category: `lifecycle_blocked`
  - next_step: record or link design/decision readiness
- `missing_required_evidence`
  - owner: `runtime`
  - category: `close_blocked`
  - next_step: add the missing evidence entries
- `missing_review_verdict`
  - owner: `runtime`
  - category: `review_blocked`
  - next_step: record an explicit review verdict
- `missing_lesson_capture`
  - owner: `runtime`
  - category: `close_blocked`
  - next_step: capture the required lesson
- `active_rework`
  - owner: `runtime`
  - category: `review_blocked`
  - next_step: finish or resolve the active rework task
- `task_blocked`
  - owner: `runtime`
  - category: `lifecycle_blocked`
  - next_step: resolve the task blocker reason

### 2. Use latest structured Coordinator rationale when Runtime blockers do not explain dispatch failure

Read the latest relevant coordination evidence for the task and map the
`dispatch_rationale_code` when present.

Initial mappings:

- `wake_readiness_blocked`
  - owner: `coordinator`
  - category: `routing_blocked`
- `route_not_found`
  - owner: `coordinator`
  - category: `routing_blocked`
- `route_ambiguous`
  - owner: `coordinator`
  - category: `routing_blocked`
- `executor_missing`
  - owner: `coordinator`
  - category: `routing_blocked`
- `lifecycle_action_unroutable`
  - owner: `coordinator`
  - category: `routing_blocked`
- `dispatch_preflight_failed`
  - owner: `coordinator`
  - category: `dispatch_preflight_failed`
- `retry_escalated`
  - owner: `coordinator`
  - category: `execution_failed`

### 3. Fall back to task failure/escalation evidence when no structured rationale exists

If the latest coordination failure/escalation event has:

- `failure_class`
- `escalation_reason`

but no rationale fields, Runtime can still produce a coarse summary.

This fallback keeps `WF6` useful even for older evidence rows.

## Suggested Runtime ownership

### Likely code locations

- `services/runtime/src/features/front-door/next-action.ts`
- `services/runtime/src/features/tasks/readiness.ts`
- `services/runtime/src/features/memory/service.ts` or task/event read
  helpers that can fetch recent coordination events for a task
- `services/runtime/src/features/tasks/types.ts`
- `services/runtime/src/features/tasks/serializers.ts`

### Likely implementation split

- Runtime task/read layer:
  - computes the normalized failure summary
- front-door read layer:
  - includes that summary in `front_door_next_action_of`
- contracts:
  - add `workflow_failure_summary` to MCP/HTTP schemas when the field is
    ready

## Suggested first implementation slice

### Narrow slice

Add `workflow_failure_summary` to `front_door_next_action_of` only for:

1. Runtime lifecycle blocker categories already present in team state
2. latest structured Coordinator rationale on `coordination_escalated`
   for:
   - `wake_readiness_blocked`
   - `route_not_found`
   - `dispatch_preflight_failed`

This gives immediate value without solving every future failure mode.

## Suggested acceptance

- Runtime can summarize task failure ownership in one structured field
- lifecycle blockers map to Runtime-owned summaries
- Coordinator rationale maps to Coordinator-owned summaries
- front doors do not need to inspect raw coordination event content for
  the first covered cases
- `front_door_next_action_of` remains the preferred task-scoped read for
  "what happened and what next?"

## Follow-on work after first slice

- add support for `route_ambiguous`, `executor_missing`,
  `lifecycle_action_unroutable`, and `retry_escalated`
- add Gateway-owned denial mapping when Gateway structured evidence is
  available
- add project-scoped aggregation for multiple blocked tasks if needed
- add docs and operator guidance for interpreting the new field
