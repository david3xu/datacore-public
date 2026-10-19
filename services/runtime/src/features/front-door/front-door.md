---
node_id: front-door
aliases: ["front-door-moc"]
kind: moc
layer: front-door
tags:
  - front-door
  - moc
---

# Front Door

Obsidian map of content for the Runtime `front-door` feature (navigation aid; the graph source of truth is the Runtime doc_node/bridge_edge events, not this folder).

## flow
- [[execution-flow.ts]] — Defines the front-door “execution transition preparation” flow that gates task progression on a shaped task state and a recommended next action.
- [[review-flow.ts]] — Orchestrates Runtime's transition from task execution onto review work by evaluating whether the task is already in a review-ready context and invokin

## guard
- [[worker-launcher-preflight.ts]] — Guard that validates launcher presence before advancing wake-worker flows, keeping tasks from proceeding when no live worker bridges exist and surfaci

## handler
- [[close-handoff.ts]] — Builds the Runtime “close handoff” payload by combining task state, review verdict context, and close-transition readiness.
- [[ledger-tasks.ts]] — Creates a new Runtime task from an open planning-ledger item while recording a corresponding ledger-link memory event.
- [[next-action.ts]] — Front Door API view builder for selecting the next lifecycle step and actor for a task.
- [[review-handoff.ts]] — Provides the review-handoff payload consumed by front-door clients, collating the task record with lifecycle readiness state so callers can surface bl
- [[review-handoff-evidence.ts]] — Surfaces the task and lifecycle readiness state that downstream tooling uses to decide whether a review handoff satisfies all required evidence and re
- [[shape-task.ts]] — Shapes a Runtime task into the execution-readiness snapshot that front doors need to decide whether a task is unblockable and what context updates rem

## helper
- [[linked-review.ts]] — Provides front-door helpers for retrieving the most relevant linked review verdict and determining whether a linked review is still active.
- [[project-next-work.ts]] — Builds a “next work” recommendation payload for the Front Door project queue, ranking tasks by readiness buckets.
- [[project-queue.ts]] — Builds the Front Door project workflow queue by correlating active tasks with next-action recommendations, routing explanations, and lifecycle-ready g
- [[project-staffing-dashboard.ts]] — Surface the queue-derived staffing dashboard that highlights assignment mismatches and routing/phase hotspots for a project-scoped front-door view.
- [[routing-explanations.ts]] — Keeps the queue/routing surfaces honest by turning the latest coordination
- [[workflow-failure.ts]] — Synthesizes a front-door-friendly workflow failure summary from Task lifecycle blockers and Coordinator escalation rationale so higher layers can desc

## projection
- [[executor-capability-projection.ts]] — Runtime-side reader and matcher for the coordinator-written executor capability projection; it converts filesystem and schema state into an explicit p
- [[executor-capability-projection-shape.ts]] — Validates and normalizes an unknown capability-projection payload into the runtime executor capability projection contract used by front-door orchestr

## service
- [[task-brief.ts]] — Runtime-side task brief assembly exposes a single `TaskBrief` payload per task so warm_start, dispatched workers, and RTC tooling stop re-scanning the

## Pending (pilot codex tasks own these)
- [[action-helpers.ts]]
- [[actions.ts]]
- [[briefing.ts]]
- [[close-flow.ts]]
- [[rework-flow.ts]]
- [[start-lifecycle-work.ts]]

