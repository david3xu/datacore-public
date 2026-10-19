---
node_id: review-handoff
aliases: ["review-handoff"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/review-handoff.ts
kind: handler
layer: front-door
depends_on:
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/workers/service.ts
risk: low
code_sha: b89c0fadffba6a17e51fda806e31236ea6ae1c11
last_verified: 2026-06-14
tags: [front-door, review-handoff, lifecycle]
---

# Review Handoff
## Summary
Provides the review-handoff payload consumed by front-door clients, collating the task record with lifecycle readiness state so callers can surface blockers, required evidence, and verdict history without probing deeper services.
## Responsibilities
- Ensure the response thread stays focused on review transitions by anchoring to the canonical task record and the injected lifecycle readiness blockers (including missing evidence or related tasks).
- Surface the required evidence list, review/rework linkage, and the most recent verdict metadata so downstream listeners can honor the gating contract for review handoffs.
- Keep the `front_door_action` tag and response shape stable so Claude Desktop/Claude Code entry points do not misinterpret the signal.
## Edges
- Reads the task metadata from `TasksService` (phase, status, project, blockers, evidence, dependencies, review/rework links).
- Relies on `WorkersService` via `getTaskTeamState` for lifecycle readiness/blockers so the response reflects the current review gating status.
## Decisions
- None beyond obeying the existing lifecycle evidence and review handoff contracts documented in the surrounding front-door plan.
## Risk / gotchas
- Changing the payload shape, field names, or the `front_door_action` constant risks breaking clients that do not re-parse new fields and rely on the coded review handoff contract.
- Omitting any of the readiness blocker metadata or verdict history would make it impossible to enforce the scoped evidence gates during external review transitions.
## Open the real code when
- You need to understand which task fields and team-state properties are included in the review-handoff response or how their nullability is handled.
- You plan to extend or redirect the review handoff to new front-door clients and must keep the `front_door_action` signal and documented payload contract intact.
