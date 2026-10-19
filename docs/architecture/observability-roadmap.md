# Datacore Observability Roadmap

Last updated: 2026-06-13

## Purpose

This document captures the staged plan for making Datacore's runtime
state observable to humans. It exists because the live system has real
silent failure modes that no current surface exposes well, and because
"build a dashboard" is a tempting answer that solves the wrong problem
if it is taken first.

It complements `docs/archive/architecture/auto-workflow-live-seat-readiness.md`:
the live-seat readiness bundle (`DCP-AUTO2`) tracks the gaps that block
the auto workflow from working at all; this roadmap tracks the gaps that
keep it working *and visible* once it does.

## Short Answer

A graphical dashboard is the eventual right answer. It is not the right
*next* answer. The single design principle for this roadmap is:

> Make the existing tools tell the truth about failure before projecting
> them onto a screen. A dashboard built on dishonest data shows the same
> lies in nicer UI.

The phases below are ordered to enforce that constraint.

## Why Now: Silent Failure Evidence

The 2026-05-04 verification session surfaced several backend conditions
that produced no clear front-door signal at the time they occurred.
Each is a concrete failure of observability, not of architecture.

| Symptom | What the front door reported | What was actually true |
| --- | --- | --- |
| `wake_worker` on `project=local` task | Action accepted, request_id returned | No Coordinator executor profile handled `project=local`; task could never dispatch. |
| `get_workers` after Runtime restart | 4-minute hang, then timeout | `mcp-remote` bridge held a dead connection to the previous Runtime container; Runtime itself was healthy. |
| `front_door_briefing.workers[].live` | `false` for all 8 registered workers | True statement, but the field is documented as a launcher-spawn hint (`launcher_session_best_effort_v1`) not a verified pickup signal. Users cannot tell the difference. |
| `wake_readiness=ready, 8 eligible workers` | Implied dispatch would succeed | None of the 8 had a matching executor profile. Readiness answered the wrong question. |
| Four `auto-workflow-*-impl` tasks blocked on `missing_lesson_capture` | Tasks listed as blocked | True, but no surfaced reason in the briefing summary; required reading individual `task_team_state` to discover. |
| `auto2-coordinator-proof-211756` assigned to `worker-main` | Task created normally | `worker-main` is only valid for `project=quickstart` per the live executor config; assignment was meaningless for `project=local`. |

Each row is a place where the system knew something the user didn't.

## Phases

The roadmap has three phases. Each later phase depends on the earlier
phases producing honest data.

### Phase 1 — CLI Status (`DCP-OBS-1`, **landed**)

Ship a single command that prints the same data a dashboard would show,
in a terminal, today. This is the cheapest validation of "what do users
actually want to see."

Acceptance:

- A `datacore status [--project <name>]` command exists in the Local
  Edition bundle.
- It calls existing reads only: `front_door_briefing`,
  `get_planning_ledgers`, `get_workers`, `get_task_team_state` for any
  blocked tasks, plus a Coordinator executor-profile read.
- Output groups state into: workers (registered vs verifiable),
  tasks with reason for blocked status, ledgers with open items,
  bridge/transport health.
- Exits non-zero when at least one task is in a state no progress action
  can resolve from the front door (e.g. no executor profile match).

Non-acceptance:

- Must not perform any write. No `update_task`, no `wake_worker`, no
  event log appends.
- Must not introduce new event types or schema fields.

### Phase 2 — Signal Honesty (`DCP-OBS-2`, **rows 2–3 landed**, row 1 designed in ADR 0021)

Make the existing front-door reads stop reporting plausible-but-untrue
conditions. This is the prerequisite for any dashboard being trustworthy.

Two specific signals are in scope:

| Signal | Current behavior | Target behavior |
| --- | --- | --- |
| `wake_worker` response | Accepts the request even when no executor profile matches the task's `(project, phase, target_agent)`. | Synchronously cross-check executor profiles before returning. If no profile can ever dispatch the request, return a structured failure with the reason and a remediation pointer. |
| `workers[].live` | Set when the launcher reports presence; not verified against any subprocess. | Either replace with a verified field (e.g. `pickup_evidence_within_seconds`) or split into `presence_claimed` and `pickup_verified` so users can see the difference. |

A third signal is recommended in scope:

- `task_team_state.lifecycle_readiness` should distinguish between
  *blocked on a front-door action* (cleanup the human can perform) and
  *blocked on a configuration gap* (no executor profile matches at all).
  These two block reasons are unrelated and conflating them produced
  most of the confusion in the 2026-05-04 session.

Acceptance:

- Each silent failure listed in *Why Now* either becomes a structured
  error response or a distinct read-side field.
- No new MCP tools are added. The fix is in the response shape of
  existing tools.
- The Phase 1 CLI is updated to surface the new fields.

### Phase 3 — Read-Only Dashboard (`DCP-OBS-3`, **landed**)

Build a graphical projection of the data exposed by Phases 1 and 2. The
dashboard's job is visibility, not control.

Acceptance:

- Read-only. No buttons that write events. All write paths remain in
  the MCP front door.
- Built on the same reads the CLI uses. No dashboard-specific data
  source, no parallel projection layer.
- Auth and audit story matches the existing front-door contract.
- Persona is the operator running Local Edition, not an end user. If a
  separate end-user persona emerges later it gets its own surface.

Out of scope, deferred to a later phase:

- Live event-stream tail (interesting, but adds a new transport channel
  and should not be the first dashboard feature).
- Cross-project aggregation (Local Edition is single-project by default;
  multi-project comes when there is real demand).
- Mobile / responsive layout.

## Sequencing Constraint

Each phase is gated on the previous one producing real artifacts in the
Runtime event log, not just code merging.

```text
Phase 1 (CLI status)
    └─ verified by: an operator runs it on a real install and the
       output matches what the operator already knew was wrong
        └─ Phase 2 (signal honesty)
            └─ verified by: each row in the *Why Now* table has
               either a structured failure response or a distinct field
                └─ Phase 3 (dashboard)
                    └─ verified by: the dashboard surfaces the
                       Phase 2 fields without inventing new ones
```

If Phase 2 lands before Phase 1 has been used by a real operator, the
team will have guessed which signals to fix without a usage signal to
guide them. If Phase 3 lands before Phase 2, it will display dishonest
data with a better font.


## Current Source Status (2026-06-13)

| Row | Status | Notes |
| --- | --- | --- |
| `DCP-OBS-1` | **Landed** | `datacore status` CLI in Local Edition bundle |
| `DCP-OBS-2` row 2 | **Landed** | Heartbeat-backed `workers[].live` / `liveness_state` |
| `DCP-OBS-2` row 3 | **Landed** | `lifecycle_readiness` blocker taxonomy + `datacore status` rendering |
| `DCP-OBS-2` row 1 | **Designed, not implemented** | ADR 0021 `dispatch_preflight` projection |
| `DCP-OBS-3` | **Landed** | Read-only dashboard + first graph-stream follow-on |
| Wave-1 Gap 10 | **Landed 0.1.65** | Evidence-gated completion + opt-in review auto-dispatch surfaces in `lifecycle_readiness` and Coordinator (`eaaec64`) |

### Detail

- `DCP-OBS-1` (`datacore status`) is landed in source. Files:
  `deploy/local-edition/datacore-status.sh`,
  `deploy/local-edition/support/datacore-status.ts`,
  `deploy/local-edition/support/datacore-status.test.ts` (now 46 unit tests).
  The script is wired into the Local Edition bundle build and verify
  lanes, so future bundles include it by default.
- Live verification on the installed bundle showed exit 0 on a clean
  state, with workers/tasks/ledgers/bridge sections rendered honestly
  including a heartbeat-derived liveness signal alongside the existing
  briefing `live` hint.
- `DCP-OBS-2` row 2 (`workers[].live` heartbeat-backed) was landed
  separately as part of `db9d3a3 Add heartbeat-backed worker liveness
  state`. The briefing now exposes `liveness_state` (enum:
  `heartbeat_live | heartbeat_stale | launcher_hint | not_live`),
  `liveness_reason`, `last_heartbeat_at`, and `stale_after_seconds` so
  callers can distinguish fresh evidence from stale launcher hints.
- `DCP-OBS-2` row 3 (lifecycle_readiness disambiguation) is fully
  landed end-to-end. Source side: `lifecycle_readiness.blockers[]`
  carries a 7-value `category` enum
  (`active_rework | missing_decision_readiness | missing_lesson_capture |
  missing_required_evidence | missing_review_verdict |
  no_eligible_worker | task_blocked`) plus optional `escalation_reason`,
  `missing_evidence`, `related_task_id` per blocker, surfaced both on
  `briefing.task_team_states[]` and on `briefing.blockers[]`. CLI side:
  `datacore status` now reads `briefing.task_team_states[]` (no extra
  HTTP calls needed — the briefing already includes them), matches each
  task to its team state by `task_id`, and renders per-task lifecycle
  blockers with category, reason, missing_evidence, related_task_id,
  and escalation_reason. Side-effect of the fix: `escalation_reason`
  is now an explicit property on the `_task-context.json` schema,
  which closes a silent breakage where Coordinator's
  `blockTaskForEscalatedFailure` writes were rejected at append by
  Runtime's published-schema gate.
- `DCP-OBS-2` row 1 (`wake_worker` synchronous executor preflight)
  has a binding decision recorded in
  [ADR 0021](../decisions/0021-wake-worker-dispatch-preflight.md): keep
  `wake_worker` asynchronous and add a `dispatch_preflight` field on
  the response, sourced from an executor-capability projection that
  Coordinator publishes for Runtime to read. The decision is
  load-bearing on a stated principle: cross-service preflight reads
  from an explicit projection, not from another service's filesystem.
  Three-state semantics (`ok | blocked | unknown`) are required;
  `unknown` exists so Runtime can stay honest when the projection is
  absent or stale. Implementation is unstarted (`DCP-OBS-2-row-1-1`
  through `-1-9` are listed in the ADR's Implementation Plan).
  This is the only remaining row of OBS-2.
- `DCP-OBS-3` (read-only dashboard) is landed in source. The dashboard
  is a vanilla-JS single-page client served by a Bun-based read-only
  HTTP server that proxies `GET /api/status` to `datacore status --json`
  and serves static assets locally bound to `127.0.0.1:5173` by default.
  Files:
  - `deploy/local-edition/support/dashboard-server.ts` (Bun.serve;
    33 unit tests covering env validation, static-path traversal,
    MIME mapping, request parsing, status invocation across all exit
    codes / timeout / spawn error / non-JSON, and end-to-end routing)
  - `deploy/local-edition/dashboard/{index.html, app.js, styles.css,
    tokens.css, assets/logo.svg}`
  - `deploy/local-edition/start-dashboard.sh`,
    `deploy/local-edition/stop-dashboard.sh` (PID-file managed,
    mirroring the host-worker-bridge precedent; non-fatal on start
    failure)
  Wired into `start-datacore-local.sh` / `stop-datacore-local.sh` and
  the bundle `build.sh` / `verify.sh` lanes. The demand spec at
  `docs/archive/architecture/observability-dashboard-demand.md` is the contract
  the implementation honors. Auth model is unchanged: the dashboard
  server reads runtime data via the bundle's existing client tokens,
  but the dashboard client never sees the bearer token; it can only
  call `/api/status` on the local loopback bind.

## Non-Goals

- Do not turn the dashboard into a control plane. Read-only stays
  read-only. Adding write buttons creates a second front door with its
  own auth/audit story.
- Do not let the dashboard become the canonical view of state. Runtime
  remains the source of truth. The dashboard is a projection.
- Do not build dashboard-specific data sources. If a field is useful in
  the dashboard, it is useful in the CLI and the MCP front door first.
- Do not solve provider-quality issues here. Worker subprocess and Azure
  quota recovery are owned by `DCP-AUTO2-8`.
- Do not solve cross-session continuity here. Per-client project context
  is owned by `DCP-AUTO2-6`.

## Open Questions

- Should the Phase 1 CLI live in the Local Edition bundle, in
  `services/coordinator`, or as a standalone Bun script in `scripts/`?
  The bundle is the right home if operators are the persona, but it
  duplicates installation if it is also useful in CI.
- Should `wake_worker`'s synchronous executor-profile check (Phase 2)
  block the response, or return the request_id with an attached
  `dispatch_preflight: { ok: false, reason: ... }` field? The latter
  preserves async semantics; the former is safer for first-time users.
- Does Phase 3 need real-time updates, or is a 5-second poll acceptable?
  Real-time requires a new transport (SSE / websocket); polling reuses
  the existing read tools. Polling is the cheaper first answer.

