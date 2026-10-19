# ADR 0022 — Runtime-Owned Task Brief via Task-Scoped `warm_start`

- **Status**: Accepted
- **Date**: 2026-05-27
- **Accepted-on**: 2026-05-27 (after Phase A + Phase B landed; Phase C required-field promotion deferred)
- **Supersedes**: none
- **Relates to**: ADR 0017 (Runtime workflow templates), ADR 0020 (Runtime-owned planning ledger), ADR 0021 (`wake_worker` dispatch preflight)

## Context

The auto-workflow loop has two distinct surfaces that today re-derive the same task context from event-log scans rather than reading a Runtime-owned, task-scoped brief:

1. **Front-door agents** call `warm_start(agent, project)` and get a prose preamble assembled from project-wide event layers (L0–L6 in `services/runtime/src/features/context/service.ts::assembleWarmStart`). When the human conversation pivots to a specific task, the front door has to re-derive what is going on with that task — its phase, status, dependencies, required evidence, acceptance criteria, latest blocker, latest controlling decisions, linked planning-ledger items — by issuing additional `get_tasks`, `get_task_team_state`, `get_facts(type=decision)`, planning-ledger reads, and `search` calls and stitching them together in the chat window.

2. **Workers dispatched by Coordinator** receive an env bag (`DATACORE_SESSION_DISPATCH_MODE`, `DATACORE_EXTERNAL_SESSION_ID`, `DATACORE_WORKER_SESSION_EVENT_ID`, `DATACORE_WORKER_TOOL`, `DATACORE_SESSION_FALLBACK_REASON`) plus an executor-defined prompt. Coordinator does not hand the worker a Runtime-owned task brief. The worker either re-derives the same context as the front door, or starts work without it. `docs/architecture/auto-workflow-current-state-and-blockers.md` calls this out as the largest remaining auto-workflow gap.

These are not two problems. They are the same problem at two consumers: there is no Runtime-owned, task-scoped brief that a caller can ask for by `task_id` alone.

`front_door_briefing` already accepts an optional `taskId` and scopes its tasks/teamState reads accordingly (`services/runtime/src/features/front-door/briefing.ts`), but its output shape is project-flavored (`active_tasks_by_phase`, `recent_decisions`, `worker_summary`) and its content is not the structured task brief described above. It is a project briefing that can be filtered, not a task brief.

`warm_start` is the natural home for a task-scoped brief because:

- It already takes `agent` (so the brief can be agent-aware), `project` (the bounding scope), `limit`, and `budget_tokens` (so the brief can be bounded). Adding `task_id` is a straight additive input.
- It already returns layered sections with a `layers_included`/`layers_dropped` budget mechanism. A task brief is a new layer family on top of the existing project layers.
- It is already the front door's entry point for "give me the context to start working." Workers and front-door agents asking the same question of Runtime should hit the same surface.

## Decision

`warm_start` gains an optional `task_id` input. When `task_id` is present, the response adds a structured `task_brief` field built from authoritative Runtime state. The existing L0–L6 project layers continue to render under their current rules; the task brief is additive, not a replacement.

### 1. Input schema change (additive)

`services/runtime/contracts/mcp/warm_start.json` `input_schema.properties` gains:

```json
"task_id": { "type": "string", "minLength": 1 }
```

`additionalProperties: false` is preserved. `required` is unchanged (only `agent` is required). When `task_id` is omitted, behaviour is bit-identical to today.

### 2. Output schema change (additive)

`output_schema.properties` gains a new optional `task_brief` field (not in `required`, so older clients keep working) with this shape:

```text
task_brief: {
  task_id,            // string, echoes input
  project,            // string, the task's project (may differ from input.project label if task is in another project)
  summary,            // string, latest task summary
  phase,              // string, current lifecycle phase
  status,             // string, current task status
  assigned_to,        // string | null
  task_type,          // string | null
  dependencies,       // string[], depends_on
  required_evidence,  // string[], from latest task context
  evidence_present,   // string[], evidence already recorded
  evidence_missing,   // string[], required_evidence minus evidence_present
  workspace_intent,   // object | null, copied from task context (target_repo_path, target_github_repo, forbidden_paths, workspace_path)
  acceptance_criteria,// string[], extracted from latest task content/decisions; empty when not present
  latest_blocker,     // object | null, { reason, escalation_reason?, missing_evidence?, related_task_id? }
  latest_actions,     // object[], recent action requests (wake_worker, send_to_review, request_rework, request_task_action)
  controlling_decisions, // object[], decisions the task references via decision_ref or that the project has marked effective. Each carries { event_id, source, summary, timestamp, status }. When ADR 0023 (decision supersession) lands, this field excludes superseded decisions; until then, all listed decisions are status: "open" by default and the field is best-effort.
  linked_ledger_items,// object[], planning-ledger items (per ADR 0020) that link to this task. Each carries { ledger_id, item_id, summary, link_kind, status }.
  current_lease,      // object | null, { lease_id, claimant_agent_id, expires_at } when leased
  worker_session,     // object | null, latest worker_session for the task ({ event_id, external_session_id, tool, state, resume_supported }) — re-uses the Coordinator concept already serialized in get_task_team_state.
  brief_event_id,     // string, the event id of the most recent task event used to compute this brief. Stable handle for cross-tool consistency.
  assembled_at        // ISO timestamp
}
```

A new layer label `LT` ("task brief") is added to `layers_included`/`layers_dropped` so the existing budget machinery can drop it under tight budgets the same way `L6` is dropped. Default behaviour: `LT` is included whenever `task_id` is set and never included when `task_id` is unset.

### 3. Assembly logic (Runtime feature)

A new feature module under `services/runtime/src/features/front-door/` (working name `assemble-task-brief.ts`) composes the brief by reading from existing services:

| Brief field | Source |
|---|---|
| `task_id`, `project`, `summary`, `phase`, `status`, `assigned_to`, `task_type` | `TasksService.getTask(taskId)` (or the existing `listTasks({ taskId })` shape) |
| `dependencies`, `required_evidence`, `evidence_present`, `evidence_missing`, `workspace_intent`, `acceptance_criteria` | latest task event context, plus the existing readiness/evidence projection used by `get_task_team_state` |
| `latest_blocker` | first blocker from `lifecycleReadiness` of `getTaskTeamState` |
| `latest_actions` | most recent N action requests for this task |
| `controlling_decisions` | `FactsService.listFacts({ type: "decision" })` filtered to ones whose context references the task or its project; ADR 0023 will tighten this once supersession exists |
| `linked_ledger_items` | `PlanningLedgersService` (ADR 0020) read of items linked to this task |
| `current_lease` | latest active lease for the task |
| `worker_session` | `WorkersService.listLatestWorkerSessions({ taskId })` (the same projection `get_task_team_state` already uses) |
| `brief_event_id` | event id of the most recent task event observed during assembly |

This module is the **single owner** of task-brief assembly. Coordinator does not implement its own version. CLI/dashboard consumers that want a brief read it through Runtime, not by replicating projection rules.

### 4. No new MCP tool

A separate `assemble_task_brief(task_id)` MCP tool was considered (see Rejected Alternatives). Extending `warm_start` is preferred because the tool already carries the right inputs (`agent`, `project`, budget knobs) and the right output shape (sections + budget bookkeeping), and the user-visible mental model is "warm_start is how I ask Runtime to set up context to work" — that is exactly what a worker asks for too.

### 5. Coordinator consumes via Runtime, not by direct projection reads

When Coordinator dispatches a task, it now records (in the `worker_session` event context) a `task_brief_event_id` referencing the brief. The worker can fetch the brief by calling `warm_start(agent=<self>, project=<task project>, task_id=<task_id>)`. Coordinator does not inline the brief into the worker prompt; the worker fetches a Runtime-owned, current-at-fetch-time brief.

This follows the same load-bearing principle ADR 0021 established for `dispatch_preflight`: cross-service preflight reads from the owning service's projection, not from filesystem reach-through. Coordinator does not assemble the brief itself; Runtime does. Coordinator only references it.

## Acceptance

This ADR is satisfied when all of the following hold:

1. `services/runtime/contracts/mcp/warm_start.json` `input_schema.properties` includes `task_id`, with `additionalProperties: false` preserved and `required` unchanged.
2. `output_schema.properties` includes `task_brief` (optional, not in `required`), and the structure matches §2 above.
3. `assembleWarmStart` in `services/runtime/src/features/context/service.ts` (or the new front-door assembler) returns a `task_brief` whenever `task_id` is set and the task exists. When the task does not exist, `warm_start` returns the project context and `task_brief: null` (or omits the field; the schema allows both per the additive design).
4. `task_brief.controlling_decisions` is documented as best-effort until ADR 0023 lands; the field is populated but may include open and provisional decisions side-by-side. ADR 0023 narrows it.
5. `task_brief.linked_ledger_items` is populated from the existing planning-ledger projection (ADR 0020). Empty array is valid.
6. Coverage:
   - New platform tests in `services/runtime/tests/platform/` exercise warm_start with and without `task_id`.
   - Surface-parity test continues to pass (the new field is wired through both HTTP and MCP transports).
   - `bun run check` and `bun run check:db` are green.
7. `services/runtime/CHANGELOG.md` `[Unreleased]` records the additive `warm_start` change.
8. `docs/architecture/api-surface.md` is regenerated.
9. Coordinator wiring (passing `task_brief_event_id` into the dispatched worker session) lands as a separate slice tracked in `services/coordinator/CHANGELOG.md` and is **not gated on this ADR's acceptance** — Runtime ships the brief first; Coordinator wiring follows.

## Migration

Two phases mirroring ADR 0021's pattern.

### Phase A — Schema field optional

1. Runtime adds `task_id` input (ignored when `task_brief` is also unsupported, but new behaviour ships with the same release).
2. Runtime adds `task_brief` to the output as optional. Older clients ignore unknown output fields.
3. Coordinator continues operating on the env-bag dispatch path; no behaviour change.
4. Front-door agents may begin requesting `task_id`-scoped warm starts.

### Phase B — Coordinator wires the brief reference

1. Coordinator publishes `task_brief_event_id` into the `worker_session` event when present.
2. Workers update their bootstrap to call `warm_start(task_id=...)` on session start.
3. The auto-workflow proof (`proofs/auto-workflow/`) gains a step that asserts the worker fetched the brief.

### Phase C — `task_brief` becomes required

After at least one minor release with the optional field shipped:

1. `output_schema` moves `task_brief` to `required` (when `task_id` is set in the input). Schema enforces the conditional via JSON Schema `if/then`.
2. Older Runtime versions cannot satisfy the new shape; the platform-compatibility matrix (ADR 0011) records which versions ship Phase B vs Phase C.

## Consequences

### Positive

- One Runtime-owned task brief shape replaces N parallel ad-hoc re-derivations across front-door agents, workers, and CLI tooling.
- The auto-workflow gap named in `auto-workflow-current-state-and-blockers.md` ("workers re-derive the same context as the front door") closes without introducing a second planner artifact, a second task model, or a second routing system. The ledger (ADR 0020) and the executor-capability projection (ADR 0021) keep their roles; the brief composes their outputs.
- Front-door tools and workers see consistent state at a single fetch (`brief_event_id` is the cross-tool consistency handle).
- Sets up the surface that ADR 0023 (decision supersession) will sharpen: the brief's `controlling_decisions` becomes filterable by `effective` status without changing the brief shape.

### Negative

- `warm_start`'s output shape grows. Clients that pre-allocate fixed-shape decoders may need to adapt — but the field is optional, so unaware clients keep working.
- Runtime's `warm_start` hot path gains a task-scoped read. The cost is bounded (one task lookup, one task-team-state projection read, plus existing layer reads); benchmarking belongs in Phase A.
- Brief assembly composes multiple feature services. A bug in any of them (tasks, facts, planning-ledgers, workers) can produce a misleading brief. Test coverage must exercise each composition explicitly.
- Coordinator wiring (Phase B) requires the host worker bridge and Local Edition launchers to forward the `task_brief_event_id`; that's deploy adapter work in `deploy/host-worker-bridge/` and `deploy/local-edition/support/` rather than service work.

### Non-goals

- This ADR does not introduce a second planner artifact or replace the planning ledger. The brief reads from the ledger; it does not own plan state.
- This ADR does not add inter-worker chat or peer-to-peer state channels.
- This ADR does not move lifecycle truth out of Runtime. Coordinator continues to own dispatch; the brief is Runtime's read-side contract.
- This ADR does not tighten decision supersession. ADR 0023 owns that. The brief surfaces decisions; ADR 0023 will define which are `effective`.
- This ADR does not change the `front_door_briefing` tool. The two tools serve different consumers (briefing is project-shaped; warm_start is agent + project + optional task brief).

## Rejected Alternatives

### Add a sibling MCP tool `assemble_task_brief(task_id)`

Considered. Rejected because the user-visible mental model becomes "two slightly different ways to ask Runtime for context", and the cross-call consistency surface doubles. Workers and front-door agents would have to choose, and any tool that wants both project layers and task brief would have to make two calls and reconcile their timing. Extending `warm_start` keeps one tool, one fetch, and one event-id for cross-consumer consistency.

### Inline the brief into Coordinator's worker prompt

Rejected for the same reasons ADR 0021 rejected Runtime reading Coordinator's executor-profile files directly: it puts Runtime knowledge on Coordinator's hot path and splits the truth model. The brief is Runtime-owned; Coordinator references it by id and the worker fetches it from Runtime.

### Put the brief on `front_door_briefing` instead of `warm_start`

Rejected. `front_door_briefing` is a periodic project read; `warm_start` is the per-session entry point. Workers should not have to call a tool whose name says "front-door" to get their task brief. And `front_door_briefing` already mixes worker catalog, role guidance, blockers, decisions, lessons — adding a task brief there bloats it further without resolving the auto-workflow gap. Keep them separate.

### Put the brief on `wake_worker`

Rejected. `wake_worker` writes intent and is asynchronous (ADR 0021); the brief must be readable any number of times during a worker's lifetime, not only at wake time. Workers fetch the brief at session start, on resume, and (per worker discretion) on long-running rework rounds.

### Make the brief a separate event type

Rejected. The brief is a projection over existing events; it is not a new event family. Persisting it as an event would couple front-door read latency to write throughput and create a stale-cache class of bug.

## Implementation Plan

This ADR is implemented by a new `DCP-BRIEF1` bundle. Tasks:

| Task | Goal |
|---|---|
| `DCP-BRIEF1-1` | Add `task_id` to `services/runtime/contracts/mcp/warm_start.json` `input_schema`. Behaviour: ignored. Tests pass through unchanged. |
| `DCP-BRIEF1-2` | Implement `assembleTaskBrief(taskId)` in a new front-door feature module. Pure function over existing service reads. Unit tests cover empty / partial / fully populated tasks. |
| `DCP-BRIEF1-3` | Wire `assembleTaskBrief` into `assembleWarmStart` when `task_id` is set. Add `LT` to `layers_included`/`layers_dropped` budget logic. |
| `DCP-BRIEF1-4` | Update `services/runtime/contracts/mcp/warm_start.json` `output_schema` to include `task_brief` as optional. Run contract drift audit. |
| `DCP-BRIEF1-5` | Platform tests in `services/runtime/tests/platform/` exercise warm_start with `task_id` for a typical task, a leased task, a task in review, a task with missing required evidence, a task linked to a planning ledger, and a task with no controlling decisions. |
| `DCP-BRIEF1-6` | `services/runtime/CHANGELOG.md` `[Unreleased]` entry; `docs/architecture/api-surface.md` regenerated. |
| `DCP-BRIEF1-7` | (Phase B, separate slice — not gated on this ADR's acceptance) Coordinator includes `task_brief_event_id` in the dispatched `worker_session`; host-bridge launchers forward the value. |
| `DCP-BRIEF1-8` | (Phase C, separate slice) `warm_start` `output_schema` requires `task_brief` when `task_id` is set. Compatibility matrix updated. |

Tasks 1–6 must land before task 7. Task 8 is gated on a clean release of tasks 1–7.

## Review Triggers

Revisit this ADR if:

- Brief assembly latency exceeds the front-door's MCP latency budget under realistic load.
- ADR 0023 (decision supersession) is rejected or substantially redesigned, in which case `controlling_decisions` shape must be revisited.
- A new Runtime-owned projection is needed by Coordinator before the ledger or worker_session surfaces stabilize.
- The front-door + worker shared-brief model produces stale-read bugs in the wild despite `brief_event_id`.
- The `front_door_briefing` and `warm_start` shapes converge enough that one tool can replace the other.
