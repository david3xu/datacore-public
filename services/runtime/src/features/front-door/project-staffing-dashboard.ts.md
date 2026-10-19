---
node_id: project-staffing-dashboard
aliases: ["project-staffing-dashboard"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/project-staffing-dashboard.ts
kind: helper
layer: front-door
depends_on:
  - services/runtime/src/features/front-door/project-queue.ts
risk: low
code_sha: f92c3122aedba4d186d8d067543f2443a6d30745
last_verified: 2026-06-14
tags: [front-door, project-staffing-dashboard]
---

# project-staffing-dashboard.ts
## Summary
Surface the queue-derived staffing dashboard that highlights assignment mismatches and routing/phase hotspots for a project-scoped front-door view.
## Responsibilities
- Request the visible queue from `FrontDoorProjectQueueService` with optional `project` and `taskLimit` filters so the dashboard stays scoped and bounded.
- Normalize blocked task arrays from the queue, then filter to those whose workflow failure codes match known staffing/assignment issues (`assigned_worker_phase_mismatch`, `assigned_worker_unregistered`, `review_assignee_conflict`, `no_eligible_worker`, `route_not_found`, `wake_readiness_blocked`).
- Build the payload returned to callers with `front_door_action = project_staffing_dashboard`, the resolved project name, a deduplicated list of staffing hotspot identifiers, the filtered mismatch task records, the total active task count (falling back to the filtered length), and the original queue snapshot for downstream consumers.
## Edges
- Depends on [[project-queue.ts]] for the queue summary contract and shapes (including lifecycle and routing blocked task collections).
## Decisions
- Treat the staffing dashboard as a projection of the queue instead of calculating new ranking logic, keeping summary metrics aligned with the queue-side truth.
- Only tasks whose workflow failure summaries include a recognized staffing hotspot code feed into `staffing_mismatch_tasks`, ensuring the dashboard stays focused on worker/route readiness issues.
## Risk / gotchas
- If the queue no longer includes `lifecycle_blocked_tasks` or `routing_blocked_tasks` arrays, the fallback to empty lists can hide upstream schema drift from this dashboard and its callers.
- The filtered mismatch set and hotspot identifiers rely on a hardcoded list of workflow failure codes; adding new staffing-related codes requires updating this helper to keep the UI comprehensive.
## Open the real code when
- You need to change which failure codes surface as staffing hotspots or to expand the definition of a staffing mismatch task.
- You must adjust how the dashboard reports total active tasks or when it falls back to the filtered mismatch count.
- You suspect the queue summary response shape has drifted (e.g., renamed `lifecycle_blocked_tasks`) and want to trace the normalization logic.
