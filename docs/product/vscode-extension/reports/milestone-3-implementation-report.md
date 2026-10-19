# Datacore for VS Code — Milestone 3 Implementation Report

- **Milestone:** 3 — Runtime-backed task list and task detail for the configured project, preserving Milestone 2 task creation.
- **Date:** 2026-06-24
- **Package:** `packages/vscode-extension/`
- **Author (event-log source):** `claude-desktop-local-20260514`
- **Spec followed:** `docs/product/vscode-extension/instructions/milestone-3-task-list-detail-instructions.md`
- **Status:** Implemented and statically validated. One definition-of-done item (manual `F5` visual confirmation) is open and must be run by a human with a live Runtime; all other items are verified headlessly.

## 1. Summary

Milestone 3 turns the Milestone 2 single tracked-task view into a small
Runtime-backed **task list** and **task detail** for the configured
`datacore.project`. The dashboard now lists recent tasks (default
`status=all`, default limit 25), lets the user select a task to inspect its
Runtime-derived detail, offers a status filter, and reloads everything on a
user-driven refresh. Milestone 2 create-from-file and create-from-selection
are preserved; after a successful create the list reloads and selects the
created task — only after reading the Runtime.

The contract-first boundary from Milestones 1–2 is unchanged: all Runtime
HTTP calls live in `src/datacore-client.ts`; the UI renders Runtime task
views and owns no task truth; there is no background polling, timer, or
backoff; no Coordinator/Gateway/worker/shell/MCP calls; and no imports from
`services/runtime/src`.

## 2. Scope and non-goals

**In scope (delivered):** recent task list for the project; task detail for a
selected task; status filter with safe defaults; manual refresh that reloads
connection, list, and selected detail; preserved Milestone 2 create;
explicit empty/loading/error/unauthorized/validation states; documentation
and validation evidence.

**Non-goals (honored — not implemented):** worker board or worker cards;
worker start/stop/claim controls; automatic code edits; code diff /
change-set visibility; multi-worker conflict resolution; review/rework
controls; evidence timeline; memory search; local Runtime installer/start/
stop; SecretStorage migration; marketplace packaging; direct Coordinator,
Gateway, worker-supervisor, shell-script, or MCP calls; and any background
polling/timers/auto-refresh.

## 3. Runtime contracts used

Milestone 3 uses Runtime HTTP only, and only the task-list endpoint already
introduced in Milestone 2.

| Concern | Canonical source | Fact relied on |
| --- | --- | --- |
| Task path | `packages/runtime-contracts/src/runtime-http-paths.ts` | `RUNTIME_TASKS_PATH = "/api/v1/tasks"`; mirrored once as `TASKS_PATH` in `src/datacore-client.ts` |
| List + detail endpoint | `services/runtime/contracts/http/openapi.yaml` (`GET /api/v1/tasks`) | `bearerAuth`; query `project`/`status`/`assigned_to`/`task_id`/`task_type`/`limit`; `200` = `{count,project,status_filter,total_tasks,tasks[]}` |
| Status filter enum | `openapi.yaml` (`GET /api/v1/tasks` `status` param) | `all`, `active`, `created`, `assigned`, `in_progress`, `blocked`, `rework`, `completed`, `failed` — mirrored as `ALLOWED_STATUS_FILTERS` |
| Task record fields | `openapi.yaml` task schema | `task_id`, `status`, `summary`, `project`, `created_at`, `updated_at`, `event_count`, optional `phase`/`assigned_to`/`task_type` |
| Create (preserved) | `services/runtime/contracts/http/task-start-request.json` | `POST /api/v1/tasks` task_start; unchanged from Milestone 2 |
| Error body | `services/runtime/contracts/http/_error.json` | `{ error: { class, message, detail? } }` |
| Reference client | `packages/runtime-client/src/coordinator.ts` | `GET` sends `Authorization` only; no forwarded-agent header for list/detail |

No new write APIs were added. The list endpoint serves both the list query
and the per-task detail query (filtered by `task_id`).

## 4. Files changed

| File | Change |
| --- | --- |
| `src/tasks.ts` | Rewritten. `TaskController` now owns the `TaskBoardView` view-model: the recent-task list (`TaskListItem[]`), the selected task detail (`TaskInfo`), the status filter, and the create flow. New: `DEFAULT_TASK_LIST_LIMIT = 25`, `DEFAULT_STATUS_FILTER = "all"`, `ALLOWED_STATUS_FILTERS`; methods `refresh`, `setStatusFilter`, `selectTask`, `createTask`, private `loadBoard`/`fetchDetail`; helpers `toListItem`/`toTaskInfo`/`describeClientError`. `checkCreateReadiness`, `generateTaskId`, and the status-label map are preserved. Never stores/logs the token; no timers. |
| `src/dashboard-webview.ts` | Rewritten task rendering. One HTML renderer now emits five sections — Connection, Project, Task List (with a status-filter `<select>` and clickable rows), Task Detail (with Copy Task ID), and Actions (create file/selection, refresh). Connection helpers unchanged. Inbound webview messages parsed into a typed union (`refresh`, `select`, `filter`, `copyTaskId`, `createFile`, `createSelection`) and routed via `handleMessage`. Strict CSP, nonce'd script, every dynamic value escaped; copy uses `vscode.env.clipboard`. No timers. |
| `src/extension.ts` | Added `reportTaskOutcome` (surfaces `TaskBoardView.error`/`notice`). `datacore.refreshTasks` now reloads connection **and** tasks (`Promise.all([status.refresh(), tasks.refresh()])`). Added commands `datacore.showTaskList` (focus the view + reload) and `datacore.copyTaskId` (copy the selected task id). Create flow and config watch unchanged. |
| `package.json` | Added two command contributions: `Datacore: Show Task List` (`datacore.showTaskList`) and `Datacore: Copy Task ID` (`datacore.copyTaskId`). No new settings — `datacore.project` already exists. |
| `src/datacore-client.ts` | **Unchanged.** `listTasks` already served both list and detail; no client edit was required. |
| `src/status.ts` | **Unchanged.** `resolveDatacoreConfig` is reused as-is. |
| `packages/vscode-extension/README.md` | Updated for Milestone 3: the five sections, list/detail/filter/copy usage, the two new commands, and validation (`check`, `compile`, audit greps, `check-docs.sh`). |
| `docs/product/vscode-extension/instructions/milestone-3-task-list-detail-instructions.md` | Appended "Implementation notes (Milestone 3)" recording the no-client-change finding, `status=all` detail rule, filter-enum source, the comment-only `services/runtime/src` grep match, and the note-not-task_start tracking decision. |

`design/roadmap.md`, `design/audit-and-drift-checklist.md`,
`design/worker-visibility.md`, `design/change-visibility-and-conflicts.md`,
and `docs/documentation-map.md` were intentionally **not** changed: Milestone
3 introduced no phase/scope/done-criteria change, no new audit rule, no
worker/code-visibility design change, and no new *authority* documentation
file. The implementation report is an evidence artifact and is not added to
the documentation map.

## 5. Request and response shapes relied on

**List** — `GET /api/v1/tasks?project=<project>&status=<filter>&limit=25`:

- `project` comes from `datacore.project`; if empty, the UI shows a
  configuration message and does **not** query the Runtime.
- `status` defaults to `all`; the filter control may set any value in
  `ALLOWED_STATUS_FILTERS`.
- `limit` is the named constant `DEFAULT_TASK_LIST_LIMIT` (25).
- The response `tasks[]` is projected to list rows by `toListItem`.

**Detail** — `GET /api/v1/tasks?project=<project>&task_id=<id>&status=all`:

- Always `status=all`, so the detail resolves regardless of the active list
  filter; the matching `task_id` record is projected by `toTaskInfo`.
- If the id is absent from the response, the UI shows
  "Task `<id>` not found in Runtime listing."

**Create (preserved)** — `POST /api/v1/tasks` task_start, body unchanged from
Milestone 2 (`source`, `project`, `summary`, `task_id`, `task_type`,
`phase`, `context` with workspace intent and a file path + line range; no
selected source text). On success the controller sets the new id as
selected and reloads the board.

**Status label mapping** (`STATUS_LABELS`; raw status always shown
alongside): `created`→Queued, `assigned`→Worker picked it up,
`in_progress`→Working, `blocked`→Needs attention, `rework`→Needs rework,
`completed`→Finished, `failed`→Failed. Unmapped values fall back to the raw
string. The filter control labels `all`→All, `active`→Active, and each
status value as `<label> (<raw>)`.

## 6. UI behavior delivered

Five sections in one renderer, used by both the activity-bar view and the
`Datacore: Open Dashboard` panel:

1. **Connection** — the Milestone 1 state (badge, message, URL, health,
   readiness, token configured, last checked). Token value never rendered.
2. **Project** — the configured `datacore.project`, or "(not set)".
3. **Task List** — a status-filter dropdown, a one-line list message
   ("N tasks for <project> (filter: f)." or "No tasks found for <project>
   (filter: f)."), an error callout when a query fails, then clickable rows
   (task id, status label + raw, summary, worker or "unassigned", updated
   time). The selected row is highlighted. Rows are keyboard-activatable
   (Enter/Space).
4. **Task Detail** — the selected task's detail rows (task id, summary,
   project, status label + raw, phase, type, worker if present, created,
   updated, event count) and a Copy Task ID button, or a message when no
   task is selected / not found.
5. **Actions** — Create Task from Current File, Create Task from Selection,
   and Refresh.

Interactions: changing the filter reloads the list; clicking a row loads its
detail; Refresh reloads connection + list + selected detail; Copy Task ID
writes the id to the clipboard. All are user-driven; there is no polling.

## 7. Error-handling behavior

No silent catches; no success-shaped fallbacks. Each condition produces a
specific, visible state (`describeClientError` is an exhaustive switch over
the five client-error kinds):

| Condition | Behavior |
| --- | --- |
| Missing Runtime URL | Reuses the Milestone 1 not-configured state; list/detail show "Set `datacore.runtimeUrl` to list tasks." and the Runtime is not queried. |
| Invalid Runtime URL/timeout | `invalid` board phase with the resolver's message; Runtime not queried. |
| Missing `datacore.project` | List/detail show "Set `datacore.project` to list tasks…"; the Runtime is not queried; create is disabled. |
| 401 / 403 | "Runtime rejected the token (HTTP …). Check `datacore.runtimeToken`." |
| 422 | "Runtime validation error (HTTP 422): `<message>`" plus a truncated `detail` when present. |
| Network timeout | Treated as unreachable, with the failing path and the timeout in the message. |
| Empty list | "No tasks found for `<project>` (filter: `<f>`)." |
| Selected task missing from response | "Task `<id>` not found in Runtime listing." |
| List query fails while a task is selected | List shows the error; detail shows "Task detail is unavailable while the list query is failing." |

## 8. Definition-of-done compliance

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | `datacore.project` drives all task list/detail queries | Done | `TaskController.loadBoard`/`fetchDetail` resolve `project` from `resolveDatacoreConfig`; empty project short-circuits without querying |
| 2 | Dashboard shows recent Runtime tasks for the project | Done; needs `F5` visual | `taskListSection` renders `board.items` from `listTasks`; live read model returns 65 tasks for `datacore-platform` (see §9) |
| 3 | Selected task detail shows Runtime-derived fields | Done; needs `F5` visual | `selectTask` → `fetchDetail` → `toTaskInfo`; `taskDetailSection` renders raw + labelled fields |
| 4 | Manual refresh reloads Runtime list/detail | Done | `datacore.refreshTasks` and the Refresh action call `status.refresh()` + `tasks.refresh()`; `refresh()` re-reads list and re-fetches the selected detail |
| 5 | Milestone 2 create-from-file/selection still work | Preserved; needs `F5` visual | `runCreateTask` + `TaskController.createTask` unchanged in flow; post-create reload selects the new task |
| 6 | No worker controls / code-change visibility / Coordinator-Gateway / shell / MCP / backend-internal imports added | Done | audit greps clean (§9); only `GET`/`POST /api/v1/tasks` used |
| 7 | TypeScript check passes | Done | `bun run check` → exit 0 |
| 8 | Compile passes | Done | `bun run compile` → exit 0 (`out/` emitted) |
| 9 | Docs guard passes | Done | `./scripts/check-docs.sh` → `check-docs: OK` |
| 10 | README and changed instruction docs updated | Done | README rewritten; instruction-doc notes appended |
| 11 | Manual `F5` validation recorded in handoff | Open | Human step; checklist in §10 — no Runtime UI can be rendered headlessly here |

Items 2, 3, and 5 are wired end-to-end and statically verified; their
**visual** confirmation in the rendered VS Code UI is part of the open `F5`
step (item 11).

## 9. Validation command results

Run from `packages/vscode-extension/` unless noted:

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict | `bun run check` (`tsc --noEmit`) | PASS (exit 0) |
| Compile/emit | `bun run compile` (`tsc -p ./`) | PASS (exit 0); `out/{datacore-client,status,tasks,dashboard-webview,extension}.js` emitted |
| Docs guard | `./scripts/check-docs.sh` (repo root) | `check-docs: OK` (exit 0) |
| No polling/timer/backoff | `grep -rnE "setInterval\|startAutoRefresh\|scheduleRefresh\|refreshBackoffMs\|2000\|15000\|1.25" src` | clean (no matches) |
| No backend-internal import | `grep -rn "services/runtime/src" src` | one match — a comment in `datacore-client.ts:7` naming the prohibition, not an import |
| Single task-path declaration | `grep -rn "TASKS_PATH *=" src` | one declaration (`datacore-client.ts:29`) |
| No URL/port literals | `grep -rnE "43123\|localhost\|127.0.0.1\|http(s)?://" src` | none |

**Live read-model evidence.** A read-only `get_tasks` for project
`datacore-platform` (the same Runtime task read model the extension's
`GET /api/v1/tasks` consumes) returned `total_tasks: 65`, including
`VSCODE-M2-TASK-STATUS` with status `completed`. This confirms the list/
detail endpoint is live and returns the project's tasks, so the list and
detail will populate from real data during `F5`.

## 10. Manual `F5` results

**Status: pending — to be run by a human with a live Runtime.** No VS Code
UI can be rendered in this headless environment, so the rendered list/detail
were not visually confirmed here. Launch the Extension Development Host from
`packages/vscode-extension/` and confirm:

1. Milestone 1 connection states still render correctly.
2. Set `datacore.project`; the task list loads from the Runtime.
3. Create a task from the current file; it appears in the list.
4. Create a task from a selection; it appears in the list.
5. Select a task; the detail shows Runtime fields (raw status + label,
   phase, type, worker if present, created/updated, event count).
6. Change the status filter; the list reloads and the behavior is clear.
7. Use Refresh; connection, list, and selected detail all reload.
8. Use Copy Task ID; the selected id is on the clipboard.
9. Confirm no token value appears in the UI or logs.

Record the outcome in this section or a README follow-up once run.

## 11. Judgment calls and deviations

1. **No client change.** `DatacoreClient.listTasks` from Milestone 2 already
   accepted `{ project, taskId?, status?, limit? }`, so it serves both the
   list and the detail query. Milestone 3 added no client method and no
   write API; the change is confined to the view-model and the webview.
2. **Detail always uses `status=all`.** Selecting a task queries by
   `task_id` with `status=all` so detail resolves even when the list filter
   would hide that task.
3. **One controller owns list + detail + filter + create.** `TaskController`
   exposes a single `TaskBoardView`; the webview is pure presentation. This
   keeps task truth in one place and avoids a second state model.
4. **Refresh reloads connection too.** Per the instructions' refresh rule,
   both the Refresh action and `Datacore: Refresh Tasks` reload connection
   *and* tasks (list + selected detail).
5. **Copy via `vscode.env.clipboard`.** The webview cannot access the
   clipboard under the strict CSP, so a `copyTaskId` message is handled in
   the extension host; `Datacore: Copy Task ID` copies the selected id.
6. **In-memory list/selection.** The list and selected task are held in
   memory for the session and re-read on every refresh; they are not
   persisted across reloads (persistence is out of scope and undocumented).
7. **Single config resolver reused.** `resolveDatacoreConfig` remains the
   one source for URL/token/timeout/project; no duplicate parsing was added.

## 12. Known limitations / follow-ups

1. The list and selected-task detail are not persisted across VS Code
   reloads (in-memory only).
2. The token still lives in Settings in plain text; SecretStorage is a
   planned follow-up before packaging.
3. Visual confirmation of the rendered UI (DoD item 11) is still open and
   needs a human `F5` run against a live Runtime.
4. The status filter offers the contract's status enum; if the Runtime adds
   new status values, `ALLOWED_STATUS_FILTERS` and the label map should be
   updated together.

## 13. Runtime event/task ids used for tracking

Milestone 3 work was recorded with a single **`note`** event — deliberately
**not** a `task_start`, so the Coordinator does not treat developer work as
runnable (see the Milestone 2 incident below). No task was created for this
milestone.

| Event | Type | Source | event_id |
| --- | --- | --- | --- |
| Milestone 3 implementation/handoff record | `note` | `claude-desktop-local-20260514` | `019ef80c-2ed1-74af-adbc-04014adc4cf9` |

For context, the Milestone 2 incident this avoids (a bare
`phase=implementation` `task_start` that the Coordinator auto-dispatched,
after which a worker edited the working tree) is recorded under task
`VSCODE-M2-TASK-STATUS`: `task_block` `019ef7c2-9bb5-74ad-bed2-b77351bd2913`
and worker self-report `task_complete`
`019ef7c5-3673-703f-a0d8-9c55885784ce`. Those events remain in the immutable
log; the auto-refresh polling the worker described was reverted in Milestone
2 and is not present in the code, which the §9 polling grep confirms.

## 14. Features intentionally not implemented

Deferred to later designed milestones (per the roadmap, worker-visibility,
and change-visibility design docs):

1. worker board / worker cards
2. worker start/stop/claim controls
3. automatic code edits
4. code diff / change-set visibility
5. multi-worker conflict resolution
6. review / rework controls
7. evidence timeline
8. memory search
9. local Runtime installer / start / stop
10. SecretStorage migration
11. marketplace packaging
12. direct Coordinator / Gateway / worker-supervisor / shell / MCP calls
13. background polling / timers / auto-refresh

Every claim in this report is cross-checkable against the code under
`packages/vscode-extension/src/`, the docs under
`docs/product/vscode-extension/`, the validation output in §9, or the
Runtime event log (§13).
