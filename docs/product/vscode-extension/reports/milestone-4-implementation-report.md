# Datacore for VS Code — Milestone 4 Implementation Report

- **Milestone:** 4 — read-only Worker Board / team visibility, on top of the Milestone 3 task list/detail.
- **Date:** 2026-06-24
- **Package:** `packages/vscode-extension/`
- **Author (event-log source):** `claude-desktop-local-20260514`
- **Spec followed:** `docs/product/vscode-extension/instructions/milestone-4-worker-visibility-instructions.md`
- **Status:** Implemented and statically validated. One definition-of-done item (manual `F5` visual confirmation) is open and must be run by a human with a live Runtime; all other items are verified headlessly.

## 1. Summary

Milestone 4 adds a sixth dashboard section, **Worker Board**, between Task
Detail and Actions. It renders two read-only Runtime views: the selected
task's **team state** (`GET /api/v1/task-team-state`) and project-level
**worker-session snapshots** (`GET /api/v1/worker-sessions`). Team state
shows the current assignee, lease claimant/expiry when present, eligible
workers with liveness, wake readiness, lifecycle readiness and blockers, and
the latest action request and review verdict when present. Worker sessions
show owner agent, tool, state, optional task id, opened/last-used/updated
times, and the resume-supported flag.

It is visibility-only. The `WorkerBoardController` exposes `refresh`,
`selectTask`, and `clear`; it never starts, stops, claims, releases, wakes,
or resumes a worker, shows code diffs, runs review/rework, executes shell,
or calls MCP/Coordinator/Gateway. The Milestone 1–3 boundary holds: all
Runtime HTTP lives in `src/datacore-client.ts`; raw Runtime states are
preserved beside human labels; there is no background polling, timer, or
backoff; and nothing imports from `services/runtime/src`. Milestone 2/3
create/list/detail/filter/copy behavior is preserved unchanged in flow.

## 2. Scope and non-goals

**In scope (delivered):** a Worker Board section; per-selected-task team
state (assignee, lease, eligible workers, liveness, wake readiness,
lifecycle readiness/blockers, latest action, latest review); project
worker-session snapshots; raw-preserving human labels; manual refresh that
reloads connection + task list/detail + team state + worker sessions; clear
empty/loading/error/unauthorized/validation/not-found states; preserved
Milestone 2/3 behavior; an optional `Datacore: Show Worker Board` command;
documentation and validation evidence.

**Non-goals (honored — not implemented):** worker start/stop/claim/release/
wake controls; worker resume controls; review/rework/approve/complete/block/
close controls; code diff or change-set visibility; multi-worker conflict
resolution; automatic code edits; evidence timeline or raw event drill-down
beyond the returned fields; memory search; local Runtime installer/start/
stop; SecretStorage migration; marketplace packaging; direct Coordinator/
Gateway/worker-supervisor/shell/MCP calls; and background polling/timers/
auto-refresh.

## 3. Runtime contracts used

Runtime HTTP only. Milestone 4 adds two read-only endpoints and no write
APIs.

| Concern | Canonical source | Fact relied on |
| --- | --- | --- |
| Paths | `packages/runtime-contracts/src/runtime-http-paths.ts` | `RUNTIME_TASK_TEAM_STATE_PATH = "/api/v1/task-team-state"`, `RUNTIME_WORKER_SESSIONS_PATH = "/api/v1/worker-sessions"`; mirrored once each as `TASK_TEAM_STATE_PATH` / `WORKER_SESSIONS_PATH` in `src/datacore-client.ts` |
| Team-state endpoint | `services/runtime/contracts/http/openapi.yaml` (`GET /api/v1/task-team-state`) | `bearerAuth`; query `task_id` (required) + `project` (optional); `200` / `401` / `403` / `404` (Task not found) / `422` |
| Team-state shape | `services/runtime/contracts/http/task-team-state-response.json` | `current_assigned_to`, `eligible_workers[]`, `lifecycle_readiness{ready,summary,blockers[]}`, `wake_readiness{state,reason,blocked_agent_id}`, `lease{claimant_agent_id,expires_at,…}\|null`, `latest_action_request\|null`, `latest_review_verdict\|null`, `status`, `summary`, `task_id` |
| Worker-sessions endpoint | `openapi.yaml` (`GET /api/v1/worker-sessions`) | `bearerAuth`; query `project`/`owner_agent`/`tool`/`task_id`/`state`/`limit` (1–100); `200` / `401` / `403` (no 404/422) |
| Worker-sessions shape | `services/runtime/contracts/http/worker-sessions-response.json` | `{count, project, sessions[]}`; each session `owner_agent`, `tool`, `state` (`active`/`stale`/`closed`), `task_id\|null`, `opened_at`, `last_used_at`, `updated_at`, `resume_supported` |
| Tasks (preserved) | `openapi.yaml`, `task-start-request.json` | `GET`/`POST /api/v1/tasks` unchanged from Milestone 3 |
| Error body | `services/runtime/contracts/http/_error.json` | `{ error: { class, message, detail? } }` |
| Reference client | `packages/runtime-contracts/src/runtime-client-contracts.ts` | local types isolated at the client boundary for later contract-type replacement |

The two endpoints were verified against these canonical contract files. They
could not be exercised live in this environment (see §10/§11): the Runtime
is not reachable over `localhost` curl here and no MCP wrapper was available
this session.

## 4. Files changed

| File | Change |
| --- | --- |
| `src/runtime-errors.ts` | **New.** The single canonical `describeClientError(error, action, tokenSettingId)` plus `truncate`, shared by both controllers. Pure (no VS Code, no settings imports — the token-setting id is passed in). |
| `src/worker-board.ts` | **New.** `WorkerBoardController` (read-only: `refresh`/`selectTask`/`clear`), the `WorkerBoardView` view-model, `DEFAULT_WORKER_SESSION_LIMIT = 50`, the raw→human label maps (`livenessLabel`/`sessionStateLabel`/`wakeStateLabel`), and the mappers from Runtime shapes to view rows. Resolves config via `resolveDatacoreConfig`; re-reads the Runtime on every refresh; never stores the token; no timers. |
| `src/datacore-client.ts` | Added path constants `TASK_TEAM_STATE_PATH` / `WORKER_SESSIONS_PATH`; the read-only types (`TaskTeamState`, `EligibleWorker`, `LifecycleReadiness`, `LifecycleBlocker`, `WakeReadiness`, `TaskLease`, `LatestActionRequest`, `LatestReviewVerdict`, `WorkerSession`, `WorkerSessionsResponse`) and inputs; matching type guards; and two methods `getTaskTeamState` / `listWorkerSessions`. Header comment updated. No write APIs added; existing methods unchanged. |
| `src/tasks.ts` | Refactored to import `describeClientError` from `runtime-errors.ts` (removed its private copy + `truncate`; dropped the now-unused `ClientError` import; the three call sites pass `FQ_RUNTIME_TOKEN`). Task view-model otherwise unchanged. |
| `src/dashboard-webview.ts` | Added the Worker Board section renderer (team state + worker sessions, between Task Detail and Actions); `renderDashboardHtml(status, board, workerBoard)`; the `select` message now also calls `workerBoard.selectTask`; the exported `reloadAll(status, tasks, workerBoard)` helper (single reload sequence) used by the Refresh message; both surfaces subscribe to `workerBoard.onDidChange` and render with all three currents. Strict CSP/nonce/escaping preserved; no new control messages; no timers. |
| `src/extension.ts` | Instantiates `WorkerBoardController`, registers it on `context.subscriptions`, passes it to both webview surfaces and the create flow; `runCreateTask` loads team state for the created task; `datacore.refreshTasks` uses `reloadAll`; config-watch uses `reloadAll`; added the `datacore.showWorkerBoard` command. |
| `package.json` | Added the `datacore.showWorkerBoard` command contribution (`Show Worker Board`, category `Datacore`). 9 commands total. No new settings. |
| `packages/vscode-extension/README.md` | Updated for Milestone 4: six sections, Worker Board behavior, the new command, the two Runtime contracts, label tables, validation (four greps), and revised non-goals. |
| `docs/product/vscode-extension/instructions/milestone-4-worker-visibility-instructions.md` | Appended "Implementation notes (Milestone 4)" (8 notes: required/optional params, 404 handling, raw-enum typing, the benign grep matches, separate controller, shared error helper, note-not-task_start, headless-exercise limitation). |

`design/roadmap.md`, `design/worker-visibility.md`,
`design/audit-and-drift-checklist.md`, and `docs/documentation-map.md` were
intentionally **not** changed: Milestone 4 implemented the already-documented
worker-visibility model with no phase/scope/done-criteria change, no audit-rule
change, and no new *authority* documentation file. The implementation report
is an evidence artifact and is not added to the documentation map.

## 5. Request and response shapes relied on

**Team state** — `GET /api/v1/task-team-state?project=<project>&task_id=<id>`:

- `task_id` is required (the selected task); `project` comes from
  `datacore.project`. Both are sent. If no task is selected, the board shows
  "select a task to see its team state" and does **not** query.
- `200` is validated by `isTaskTeamState` (object with `eligible_workers[]`,
  `lifecycle_readiness`, and `wake_readiness` of the right shapes) and mapped
  to a `TeamStateView`.
- `404` → the `http-error` kind with `httpStatus: 404`, rendered as "Task
  team state not found for `<id>`" without clearing the task list.
- `422` → validation message (+ truncated detail when present); `401`/`403` →
  unauthorized; timeout → unreachable.

**Worker sessions** — `GET /api/v1/worker-sessions?project=<project>&limit=50`:

- `project` from `datacore.project`; `limit` is the named constant
  `DEFAULT_WORKER_SESSION_LIMIT` (50).
- `200` is validated by `isWorkerSessionsResponse` and mapped to
  `WorkerSessionRow[]`. An empty list shows "No worker sessions found for
  `<project>`."

**Tasks (preserved)** — `GET`/`POST /api/v1/tasks` exactly as in Milestone 3
(list `?project=&status=&limit=25`, detail `?project=&task_id=&status=all`,
create `task_start`). No change.

Only the fields the Worker Board renders are typed locally. Raw enum fields
(`liveness_state`, session `state`, `wake_readiness.state`, blocker
`category`, action, verdict) are typed as `string` so an unmapped value
renders raw; nullable objects (`lease`, `latest_action_request`,
`latest_review_verdict`) are read defensively. Lease `released_at` and
session `last_resumed_at`/`closed_at` are intentionally not typed locally
because they are not rendered.

## 6. UI behavior delivered

Six sections in one renderer, used by both the activity-bar view and the
`Datacore: Open Dashboard` panel:

1. **Connection** — Milestone 1 state (token never rendered).
2. **Project** — configured `datacore.project`, or "(not set)".
3. **Task List** — Milestone 3 recent tasks + status filter (unchanged).
4. **Task Detail** — Milestone 3 selected-task detail + Copy Task ID (unchanged).
5. **Worker Board** — new. *Team state* sub-section: selected task id or
   "select a task"; status; assigned worker or "unassigned"; lease claimant
   and expiry when present; wake readiness label + raw state + reason;
   lifecycle ready/not-ready + summary + blocker count; blocker category/reason
   cards; latest action (+ requested assignee) and latest review verdict when
   present; eligible-worker cards (agent id; live/not live; liveness label +
   raw state; reason; last heartbeat / launcher / CLI / model when present).
   *Worker sessions* sub-section: per-session cards (owner agent; state label
   + raw state; tool; resume supported/not; task id or "no task"; updated
   time). Loading/empty/error/not-found messages per state.
6. **Actions** — create from file, create from selection, refresh (unchanged).

Interactions: selecting a task row loads its detail (task layer) and its
team state (worker layer); the status filter reloads the list and preserves
the selected task's team state; Refresh reloads connection + list + detail +
team state + worker sessions via the single `reloadAll` sequence; creating a
task reloads the list, selects the created task, and loads its team state;
`Datacore: Show Worker Board` focuses the view and reloads worker
visibility. All loads are user-driven — there is no polling, timer, or
auto-refresh, and there are no worker-control, review/rework, or code-edit
controls anywhere in the UI.

## 7. Worker / team-state mapping (raw → human labels)

The raw Runtime value is always shown beside the label (`label (raw)` when
they differ); an unmapped value falls back to the raw string.

Task status (preserved from Milestone 3): `created`→Queued,
`assigned`→Worker picked it up, `in_progress`→Working, `blocked`→Needs
attention, `rework`→Needs rework, `completed`→Finished, `failed`→Failed.

Eligible-worker liveness (`liveness_state`):

| Raw | Label |
| --- | --- |
| `heartbeat_live` | Live |
| `heartbeat_stale` | Stale heartbeat |
| `heartbeat_invalid` | Invalid heartbeat |
| `launcher_hint` | Launcher hint |
| `not_live` | Not live |

Worker-session state (`state`): `active`→Active, `stale`→Stale,
`closed`→Closed.

Wake readiness (`wake_readiness.state`): `ready`→Ready, `leased`→Leased,
`no_eligible_worker`→No eligible worker.

Other raw fields surfaced verbatim (no relabelling): `current_assigned_to`,
lease `claimant_agent_id` and `expires_at`, blocker `category` and `reason`,
`lifecycle_readiness.ready`/`summary`, `wake_readiness.reason` and
`blocked_agent_id`, latest action `action` (+ `requested_assigned_to`),
latest review `verdict`, and session `tool`, `task_id`, `resume_supported`,
and timestamps. The `live` boolean renders as "live"/"not live".

## 8. Error-handling behavior

No silent catches, no success-shaped fallbacks. `describeClientError` (the
shared helper) is an exhaustive switch over the five client-error kinds.

| Condition | Behavior |
| --- | --- |
| Missing Runtime URL | Reuses the not-configured state; Worker Board shows "Set `datacore.runtimeUrl` to load worker visibility."; Runtime not queried. |
| Invalid Runtime URL/timeout | `invalid` board phase with the resolver's message; Runtime not queried. |
| Missing `datacore.project` | Worker Board shows "Set `datacore.project` to load worker visibility."; Runtime not queried. |
| No selected task | Team state shows "Select a task to see its team state."; team state is **not** queried; worker sessions still load. |
| 401 / 403 | "Runtime rejected the token (HTTP …). Check `datacore.runtimeToken`." |
| 422 | "Runtime validation error (HTTP 422): `<message>`" + truncated detail when present. |
| 404 (team state) | "Task team state not found for `<id>`." — task list is not cleared. |
| Network timeout | Unreachable, with the failing path and the timeout in the message. |
| Empty eligible-worker list | "No eligible workers reported for this task." appended to the team-state message. |
| Empty worker-session list | "No worker sessions found for `<project>`." |
| Worker-sessions query fails | Worker-sessions sub-section shows the error; team state still renders. |

## 9. Definition-of-done compliance

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | `datacore.project` drives all worker-session and team-state queries | Done | `WorkerBoardController.refresh`/`selectTask` resolve `project` via `resolveDatacoreConfig`; empty project short-circuits without querying |
| 2 | Selected task team state comes from `GET /api/v1/task-team-state` | Done; needs `F5` visual | `getTaskTeamState` → `fetchTeam` → `toTeamStateView`; rendered in `teamStateHtml` |
| 3 | Project worker sessions come from `GET /api/v1/worker-sessions` | Done; needs `F5` visual | `listWorkerSessions` → `fetchSessions` → `toWorkerSessionRow`; rendered in `workerSessionsHtml` |
| 4 | Worker liveness/session states show human labels while preserving raw | Done | label maps in `worker-board.ts`; `labelWithRaw` in the webview always shows the raw value (§7) |
| 5 | Lifecycle/wake/blockers/lease/latest action/latest review visible when returned | Done; needs `F5` visual | `toTeamStateView` maps all six; `teamStateHtml` renders them conditionally |
| 6 | Manual refresh reloads connection, list/detail, team state, worker sessions | Done | `reloadAll` = `Promise.all([status.refresh(), tasks.refresh()])` then `workerBoard.refresh(selectedTaskId)`; used by Refresh action and `datacore.refreshTasks` |
| 7 | Milestone 2/3 create/list/detail/filter/copy still work | Preserved; needs `F5` visual | `TaskController` unchanged in flow; only its private error helper moved to `runtime-errors.ts` |
| 8 | No worker controls / code-change visibility / Coordinator-Gateway / shell / MCP / backend-internal imports added | Done | audit greps (§10): no shell/control verbs; only read-only field references and a non-goals comment |
| 9 | TypeScript check passes | Done | `bun run check` → exit 0 |
| 10 | Compile passes | Done | `bun run compile` → exit 0 (`out/` has 7 JS incl `runtime-errors.js`, `worker-board.js`) |
| 11 | Docs guard passes | Done | `./scripts/check-docs.sh` → `check-docs: OK` |
| 12 | README and changed instruction docs updated | Done | README rewritten; instruction-doc notes appended |
| 13 | Formal implementation report exists | Done | this file |
| 14 | Manual `F5` validation recorded, or marked pending with reason | Open (pending) | §11 — no Runtime UI renders headlessly; the two endpoints aren't reachable via `localhost` curl here |

Items 2, 3, 5, and 7 are wired end-to-end and statically verified; their
**visual** confirmation in the rendered VS Code UI is part of the open `F5`
step (item 14).

## 10. Validation command results

Run from `packages/vscode-extension/` unless noted:

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict | `bun run check` (`tsc --noEmit`) | PASS (exit 0) |
| Compile/emit | `bun run compile` (`tsc -p ./`) | PASS (exit 0); `out/` = `runtime-errors.js`, `datacore-client.js`, `status.js`, `tasks.js`, `worker-board.js`, `dashboard-webview.js`, `extension.js` |
| Docs guard | `./scripts/check-docs.sh` (repo root) | `check-docs: OK` (exit 0) |
| Command count | `package.json` `contributes.commands` | 9 (adds `datacore.showWorkerBoard`); no new settings |

Audit greps (exact `instructions` set):

1. `grep -rE "setInterval|startAutoRefresh|scheduleRefresh|refreshBackoffMs|2000|15000|1.25" src` → **clean** (no matches). No new timer; the only `setTimeout` in the package remains the Milestone 1 fetch-abort timer in `datacore-client.ts` (not matched by this grep and not a polling loop).
2. `grep -rn "services/runtime/src" src` → **one match**, a comment in `datacore-client.ts:7` naming the prohibition, not an import.
3. `grep -rnE "/api/v1/(tasks|task-team-state|worker-sessions)" src` → the three path constants declared once each (`datacore-client.ts:34` `TASKS_PATH`, `:37` `TASK_TEAM_STATE_PATH`, `:40` `WORKER_SESSIONS_PATH`); all other matches are doc comments / JSDoc.
4. `grep -rnE "child_process|exec\(|spawn\(|wake_worker|claim|release|resume" src` → **13 matches, all benign** — no `child_process`, `exec(`, `spawn(`, or `wake_worker`; no control verbs. Enumerated:

| Line | Match | Why it is read-only |
| --- | --- | --- |
| `datacore-client.ts:178` | `claimant_agent_id` (type) | raw lease field |
| `datacore-client.ts:180` | `claimed_at` (type) | raw lease field |
| `datacore-client.ts:224` | `resume_supported` (type) | raw session field |
| `datacore-client.ts:399` | `value.resume_supported` (guard) | reading the raw field |
| `worker-board.ts:4` | "claims, releases, … resumes" (comment) | states these controls are **not** implemented |
| `worker-board.ts:87` | `resumeSupported` (row field) | renders the resume flag |
| `worker-board.ts:91` | `claimant` (lease summary field) | renders lease claimant |
| `worker-board.ts:93` | `claimedAt` (lease summary field) | renders lease claimed time |
| `worker-board.ts:180` | `resumeSupported: session.resume_supported` (mapper) | copy of the raw field |
| `worker-board.ts:186` | `claimant: lease.claimant_agent_id` (mapper) | copy of the raw field |
| `worker-board.ts:188` | `lease.claimed_at` → `claimedAt` (mapper) | copy of the raw field |
| `dashboard-webview.ts:305` | `resume …`/`resumeSupported` (render) | label text + the resume flag |
| `dashboard-webview.ts:332` | `row("Lease claimant", team.lease.claimant)` (render) | renders lease claimant |

`release` appears only in the `worker-board.ts:4` non-goals comment — no
`released_at`/`last_resumed_at` field is typed locally.

**Live read-model evidence.** A read-only `get_tasks` for project
`datacore-platform` (the same task read model the extension's
`GET /api/v1/tasks` consumes) returned `total_tasks: 65`, confirming the
Runtime is live. The two new endpoints could not be exercised here (see §11).

## 11. Manual `F5` results

**Status: pending — to be run by a human with a live Runtime.** No VS Code
UI renders in this headless environment, and the two new endpoints are not
reachable here: a direct `curl http://localhost:43123/api/v1/task-team-state…`
and `…/worker-sessions` returned `HTTP 000` (the Runtime is reached by the
MCP layer through a different channel), and no MCP wrapper for these two
endpoints was available this session. Their request/response shapes were
therefore verified against the canonical contract schemas (§3). Launch the
Extension Development Host from `packages/vscode-extension/` and confirm:

1. Milestone 1 connection states still render correctly.
2. Set `datacore.project`; the task list loads from the Runtime.
3. Select a task; task detail still shows Runtime fields.
4. Worker Board loads the selected task's team state.
5. Eligible workers show liveness labels plus raw states.
6. Worker sessions show project-level snapshots with state label + raw.
7. Refresh reloads connection, list/detail, team state, and worker sessions.
8. Create from current file — list/detail/team-state reload behavior is clear.
9. Create from selection — list/detail/team-state reload behavior is clear.
10. No token appears in the UI or logs.
11. There are no worker-control, review/rework, code-edit, or auto-refresh controls.

Record the outcome here or in a README follow-up once run.

## 12. Judgment calls and deviations

1. **Separate `WorkerBoardController`.** Worker visibility is its own
   view-model rather than more state on `TaskController`. The `TaskController`
   stays the single owner of the selected task id; the worker board is told
   that id (via `selectTask(taskId)` and `refresh(selectedTaskId)`), so task
   selection is single-sourced and worker rendering is decoupled from task
   rendering.
2. **`describeClientError` extracted to `runtime-errors.ts`.** Both
   controllers need the same error vocabulary; rather than duplicate it, it
   moved to a shared pure module (token-setting id passed as a parameter to
   keep the module free of `vscode`/settings imports). `tasks.ts` was
   refactored to import it (behavior unchanged).
3. **404 via the existing `http-error` kind.** Rather than add a `not-found`
   `ClientError` variant (which several exhaustive switches would need to
   handle), the team-state 404 is detected by `httpStatus === 404` at the
   controller and rendered as "not found" without clearing the list.
4. **Raw enums typed as `string`.** Forward-compatible: a new Runtime enum
   value renders raw instead of failing the guard. Labels are applied with a
   fallback and the raw value is always shown.
5. **Minimal local types.** Only rendered fields are typed. Lease
   `released_at` and session `last_resumed_at`/`closed_at` are omitted from
   local types because they are not rendered; this also keeps the
   worker-control audit grep to read-only `claimant`/`resume_supported`
   matches (§10).
6. **Single `reloadAll` reload sequence.** Defined once in
   `dashboard-webview.ts` and reused by the Refresh message and the
   `datacore.refreshTasks` command, so there is one definition of "reload
   everything" (connection + tasks, then worker board for the selected task).
7. **Filter preserves team state.** Changing the status filter reloads the
   task list/detail but leaves the selected task's team state in place (team
   state is queried by `task_id` directly), matching the spec's
   "preserve or clearly reset" allowance.
8. **No client change to existing methods.** The Milestone 2/3 `createTask`/
   `listTasks` and their types are untouched; only additive methods/types
   were introduced.

## 13. Known limitations / follow-ups

1. The task list, detail, team state, and worker sessions are held in memory
   for the session and are not persisted across VS Code reloads.
2. The token still lives in Settings in plain text; SecretStorage is a
   planned follow-up before packaging.
3. Visual confirmation of the rendered UI (DoD item 14) is open and needs a
   human `F5` run against a live Runtime.
4. The two new endpoints were not exercised live in this environment
   (`HTTP 000` over `localhost`; no MCP wrapper this session); shapes are
   verified against the canonical contract schemas only.
5. Raw enum label maps cover today's contract values; if the Runtime adds
   new `liveness_state`/session-`state`/`wake_readiness.state` values, the
   label maps should be extended (the UI already renders the raw value).

## 14. Runtime event/task ids used for tracking

Milestone 4 work was recorded with a single **`note`** event — deliberately
**not** a `task_start`, so the Coordinator does not treat developer work as
runnable (see the Milestone 2 incident below). No task was created for this
milestone.

| Event | Type | Source | event_id |
| --- | --- | --- | --- |
| Milestone 4 implementation/handoff record | `note` | `claude-desktop-local-20260514` | `019ef84e-8b23-778c-804e-0802640c46c6` |

For context, the Milestone 2 incident this avoids (a bare
`phase=implementation` `task_start` that the Coordinator auto-dispatched,
after which a worker edited the working tree) is recorded under task
`VSCODE-M2-TASK-STATUS`: `task_block`
`019ef7c2-9bb5-74ad-bed2-b77351bd2913` and worker self-report
`task_complete` `019ef7c5-3673-703f-a0d8-9c55885784ce`. Those events remain
in the immutable log; no polling/timer code exists in this milestone, which
the §10 grep confirms.

## 15. Features intentionally not implemented

Deferred to later designed milestones (per the roadmap, worker-visibility,
and change-visibility design docs):

1. worker start/stop/claim/release/wake controls
2. worker resume controls
3. review / rework / approve / complete / block / close controls
4. code diff visibility
5. code change sets
6. multi-worker conflict resolution
7. automatic code edits
8. evidence timeline or raw event drill-down beyond returned fields
9. memory search
10. local Runtime installer / start / stop
11. SecretStorage migration
12. marketplace packaging
13. direct Coordinator / Gateway / worker-supervisor / shell / MCP calls
14. background polling / timers / auto-refresh

Every claim in this report is cross-checkable against the code under
`packages/vscode-extension/src/`, the docs under
`docs/product/vscode-extension/`, the contract files under
`services/runtime/contracts/http/` and `packages/runtime-contracts/src/`,
the validation output in §10, or the Runtime event log (§14).
