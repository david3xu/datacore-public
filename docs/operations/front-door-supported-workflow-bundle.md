# Front-Door Supported Workflow Bundle

Last updated: 2026-05-09

## Purpose

This document consolidates the currently supported Runtime-first
front-door workflow bundle after the first workflow-productization
implementation wave.

It answers one practical operator question:

> Which Runtime front-door reads, helpers, and proof surfaces are now
> the supported workflow bundle for day-to-day implementation,
> review/rework, and close work?

Use this document as the concise operator/support bundle reference after
reading the higher-level front-door handbook.

## Relationship to other docs

This document does **not** replace:

- `docs/operations/front-door-claude-desktop-handbook.md` — detailed
  front-door usage guide
- `docs/operations/claude-desktop-auto-workflow.md` — multi-round
  operating protocol
- `docs/operations/front-door-proof.md` — executable front-door proof
- `docs/operations/product-health-and-release-readiness.md` — product
  health gates and support bundle authority
- `docs/architecture/whole-codebase-implementation-plan.md` — current
  implementation stream authority

Use this document when you need the compact supported-bundle view.

## Supported front-door reads

Task-scoped reads:

- `front_door_next_action_of`
- `front_door_health_of`
- `get_task_team_state`
- `review_handoff_of`
- `review_handoff_evidence`
- `close_handoff_of`
- `shape_task_for_execution`

Project-scoped reads:

- `front_door_briefing`
- `project_workflow_queue`
- `project_next_work_set`
- `project_staffing_dashboard`

These reads are Runtime-owned and should be preferred over chat-memory
reconstruction.

## Supported front-door transition helpers

Execution / continuation:

- `explain_task_blockers`
- `continue_task`
- `prepare_execution_transition`

Review / rework:

- `prepare_review_flow`
- `send_to_review`
- `request_rework`
- `resume_rework_flow`
- `record_review_verdict`

Close:

- `prepare_close_transition`
- `close_handoff_of`

These helpers remain thin Runtime-backed surfaces. They do not replace
Runtime truth and they do not make Coordinator a second lifecycle owner.

## Supported workflow stories

The currently supported workflow bundle covers these stories:

1. Implementation readiness and execution continuation
2. Implementation -> review preparation
3. Review verdict -> rework loop
4. Rework -> execution resume
5. Approved work -> close readiness
6. Project queue summarization and next-work prioritization
7. Project staffing / assignment mismatch diagnosis

## Supported proof surfaces

Primary proof commands:

```bash
bash scripts/front-door-proof.sh
bash scripts/prove-human-ai-team-flow.sh
bash scripts/prove-auto-workflow.sh
```

Supporting proof families:

- `proofs/front-door/`
- `proofs/human-ai-team-flow/`
- `proofs/auto-workflow/`

These proofs now cover the supported helper family rather than only raw
low-level task writes.

## Support lane guidance

When triaging operator/front-door issues, use this order:

1. `front_door_briefing`
2. the most specific task/project helper for the complaint
3. `front-door-proof` or `human-ai-team-flow` proof artifacts if the
   issue is workflow-story-level
4. `product-health --quick` if the issue may be broader than one helper

If the operator cannot explain the issue from Runtime-owned reads, treat
that as a product gap rather than inventing an ad hoc state channel.

## Product-health relationship

This supported workflow bundle is now part of the product support story,
but it does **not** replace product-health gates.

- `product-health --quick` remains the root health gate
- `front-door-proof` remains the explicit front-door story proof
- `prove-human-ai-team-flow` remains the lifecycle-flow wrapper proof

The bundle is supported when:

- docs are in sync
- Runtime contracts have not drifted
- focused tests pass
- the front-door proofs remain green

## Current limits

The current supported bundle still has limits:

- project-level orchestration is advisory, not full autonomous planning
- guided transitions remain task-scoped first slices
- reviewer/staffing diagnosis is clearer, but not a full staffing planner
- full graph/dashboard/operator observability work is still a separate
  future stream

## Summary

The supported front-door workflow bundle is now:

- Runtime-first
- helper-based rather than chat-convention-based
- proof-backed at the workflow-story level
- suitable for operator use as long as Runtime reads remain the source
  of truth
