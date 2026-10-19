---
node_id: executor-capability-projection
aliases: ["executor-capability-projection"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/executor-capability-projection.ts
kind: projection
layer: front-door
depends_on:
  - packages/runtime-contracts/executor-capability-projection
  - services/runtime/src/features/front-door/executor-capability-projection-shape.ts
  - services/runtime/src/platform/logging/index.ts
risk: medium
code_sha: e4addcf51ea9305f900c714eb25c677762693392
last_verified: 2026-06-14
tags:
  - front-door
  - executor-capability-projection
---

# executor-capability-projection.ts
## Summary
Runtime-side reader and matcher for the coordinator-written executor capability projection; it converts filesystem and schema state into an explicit preflight decision for `wake_worker`.

## Responsibilities
- Provide a single source of truth for how Runtime reads the projection from a configured filesystem path.
- Enforce projection freshness and validity: never treat missing/unreadable/malformed/stale files as certainty.
- Validate contract versioning (`PROJECTION_CONTRACT_V1`) before performing capability matching.
- Evaluate whether a task identity is covered by any capability tuple in the projection, using coordinator-mirrored matcher semantics.
- Produce `DispatchPreflightResult` values that downstream dispatch/wake logic can attach verbatim to worker wake responses.
- Resolve reader configuration from env vars with safe defaults and warn-only behavior on invalid max-age values.

## Edges
- Depends on `services/runtime/src/features/front-door/executor-capability-projection-shape` for projection-shape validation and formatting helpers.

## Decisions
- Contract version gating: only projections with `contract === PROJECTION_CONTRACT_V1` can yield `PREFLIGHT_STATUS_OK`.
- Missing/unavailable/stale projection handling is modeled as a `unknown` read result, then mapped to blocked/unknown `DispatchPreflightResult` with remediation payloads.

## Risk / gotchas
- Staleness is determined solely by `generated_at` vs `maxAgeSeconds`; if Coordinator freshness expectations change, the env-driven threshold must stay aligned.
- Capability matching is identity-dimension sensitive (`project`, `phase`, `taskType`, `assignedTo`); omitting identity fields can broaden or narrow matches.
- Preflight results are intended to be attached to wake-worker responses; treating `unknown` as OK will break safety guarantees.

## Open the real code when
- You need to change projection freshness semantics (env defaults, timestamp parsing, or max-age comparisons).
- You need to change preflight status mapping (blocked vs unknown reasons/remediation payloads).
- You need to update the capability matching rules or the task identity dimensions used for selection.
- You need to update the remediation “allowed shape” or “verify_with” expectations.
