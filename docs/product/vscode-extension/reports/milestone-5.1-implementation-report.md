# Datacore for VS Code — Milestone 5.1 Implementation Report

- **Milestone:** 5.1 — source-architecture refactor only (no product behavior change).
- **Date:** 2026-06-24
- **Package:** `packages/vscode-extension/`
- **Author (event-log source):** `claude-desktop-local-20260514`
- **Spec followed:** `docs/product/vscode-extension/instructions/milestone-5.1-source-architecture-refactor-instructions.md`
- **Status:** Complete and statically validated. One definition-of-done item (manual `F5` visual confirmation) is open and must be run by a human with a live Runtime; all other items are verified headlessly.

## 1. Summary of the refactor

Milestone 5.1 split the two ~870-line monolith modules
(`src/dashboard-webview.ts`, `src/datacore-client.ts`) and reorganized the
package into five clearly-owned source areas — `runtime/` (the Runtime HTTP
boundary), `controllers/` (view-model state), `webview/` (rendering + message
parsing, with one renderer per section under `webview/sections/`),
`commands/` (the create-task and refresh flows), and `shared/`
(label/format/escape/config helpers) — leaving `src/extension.ts` as a thin
activation/wiring entrypoint.

This is a move-and-reorganize change, not a rewrite. Behavior is preserved
exactly: the same settings, commands, activation events, Runtime request
paths and shapes, response guards, error messages, webview sections and
labels, manual-refresh sequence, and all Milestone 1–5 non-goals. Exported
names that cross module boundaries were kept stable
(`DatacoreClient`, `StatusController`, `TaskController`,
`WorkerBoardController`, `TimelineController`, `DatacoreStatusViewProvider`,
`openDashboardPanel`, `renderDashboardHtml`, `reloadAll`, `runCreateTask`,
etc.). TypeScript strict check and compile both pass; the package now emits
the same set of JavaScript modules, nested to mirror the new `src/` tree.

The refactor also removed one pre-existing duplication: the `"datacore"`
configuration-section literal, which was declared in both the old `status.ts`
and the old `extension.ts`, is now declared once in `shared/config.ts`
(`CONFIG_SECTION`) and imported by both the resolver and the entrypoint.

## 2. Pre-refactor and post-refactor source layout

**Before (8 files, 3677 lines):**

```text
src/dashboard-webview.ts   872
src/datacore-client.ts     870
src/tasks.ts               455
src/worker-board.ts        451
src/timeline.ts            448
src/status.ts              321
src/extension.ts           219
src/runtime-errors.ts       41
```

**After (27 files, 3831 lines):**

```text
src/extension.ts                          104
src/runtime/endpoints.ts                   41
src/runtime/types.ts                      250
src/runtime/guards.ts                     210
src/runtime/errors.ts                      37
src/runtime/client.ts                     414
src/controllers/status-controller.ts      240
src/controllers/task-controller.ts        420
src/controllers/worker-board-controller.ts 417
src/controllers/timeline-controller.ts    423
src/webview/dashboard.ts                  208
src/webview/html.ts                        18
src/webview/styles.ts                      41
src/webview/messages.ts                    84
src/webview/sections/connection.ts        120
src/webview/sections/project.ts            11
src/webview/sections/task-list.ts          70
src/webview/sections/task-detail.ts        45
src/webview/sections/worker-board.ts      148
src/webview/sections/timeline-evidence.ts 163
src/webview/sections/actions.ts            12
src/commands/create-task.ts               131
src/commands/refresh.ts                    22
src/shared/labels.ts                       94
src/shared/config.ts                       83
src/shared/format.ts                       15
src/shared/escape.ts                       10
```

The total grew by ~154 lines, entirely from per-module header comments; no
behavior was added. The two former monoliths no longer exist; the largest
module is now `timeline-controller.ts` at 423 lines (see §8 for the
no-file-over-600 check).

## 3. Files moved / renamed / split

| Old file | New location(s) |
| --- | --- |
| `datacore-client.ts` (870) | `runtime/endpoints.ts` (paths + protocol constants, now exported, declared once), `runtime/types.ts` (all request/response types + `ClientError`/`Result`/`DatacoreClientOptions`), `runtime/guards.ts` (`isObject` + all response guards + `extractRuntimeError`), `runtime/client.ts` (`DatacoreClient` + `RawResponse`) |
| `runtime-errors.ts` (41) | `runtime/errors.ts` (`describeClientError`); its `truncate` helper moved to `shared/format.ts` (now also used by the timeline controller) |
| `status.ts` (321) | `controllers/status-controller.ts` (`StatusController` + status view-model types + probe state machine); the config resolver (`resolveDatacoreConfig`, `FQ_*`, `CONFIG_SECTION`, `ResolvedConfig`) moved to `shared/config.ts` |
| `tasks.ts` (455) | `controllers/task-controller.ts` (`TaskController` + task view-model types + `generateTaskId` + `DEFAULT_TASK_LIST_LIMIT`); status-label map + filter constants (`statusLabel`, `DEFAULT_STATUS_FILTER`, `ALLOWED_STATUS_FILTERS`) moved to `shared/labels.ts` |
| `worker-board.ts` (451) | `controllers/worker-board-controller.ts` (`WorkerBoardController` + view-model types + mappers + `DEFAULT_WORKER_SESSION_LIMIT`); liveness/session/wake label maps moved to `shared/labels.ts` |
| `timeline.ts` (448) | `controllers/timeline-controller.ts` (`TimelineController` + view-model types + classification + `DEFAULT_TIMELINE_EVENT_LIMIT`); event-type label map moved to `shared/labels.ts`; `truncate` now imported from `shared/format.ts` |
| `dashboard-webview.ts` (872) | `webview/dashboard.ts` (`renderDashboardHtml`, `setWebviewHtml`, `DatacoreStatusViewProvider`, `openDashboardPanel`), `webview/html.ts` (`nonce`, `row`), `webview/styles.ts` (`DASHBOARD_STYLES`), `webview/messages.ts` (`handleMessage` + parsing + `copyTaskId`), and one renderer per section under `webview/sections/` (connection, project, task-list, task-detail, worker-board, timeline-evidence, actions) |
| `extension.ts` (219) | `extension.ts` (104, thin wiring) + `commands/create-task.ts` (`gatherContext`, `runCreateTask`, `reportTaskOutcome`, `STATUS_VIEW_FOCUS`) + `commands/refresh.ts` (`reloadAll`, moved out of the old dashboard-webview) |

No new module introduces product behavior; every function/type above is the
same code relocated, with imports repointed to the new module paths and stale
"this lives in file X" comments removed.

## 4. Behavior-preservation statement

No user-visible behavior changed. Specifically preserved, exactly:

1. **Settings** — `datacore.runtimeUrl`, `datacore.runtimeToken`,
   `datacore.requestTimeoutMs`, `datacore.project` (names, defaults, and
   resolution/validation logic unchanged; the resolver moved file but not
   behavior).
2. **Commands** — all ten command ids and their handlers (§6).
3. **Activation events** — `onView:datacore.statusView` (unchanged in
   `package.json`).
4. **Runtime request paths and shapes** — `/health`, `/ready`,
   `GET`/`POST /api/v1/tasks`, `GET /api/v1/task-team-state`,
   `GET /api/v1/worker-sessions`, `GET /api/v1/search` with identical query
   construction and request bodies (§5).
5. **Response guards and error behavior** — the same guards and the same
   `describeClientError` mapping produce the same user-facing messages,
   including the not-configured / invalid / unauthorized / 422 / 404 / empty
   / "not reported" states.
6. **Webview sections and visible labels** — the same seven sections in the
   same order with the same status, event-type, liveness, session, and wake
   labels, and the raw value always shown beside the label (§7).
7. **Manual-refresh behavior** — the single `reloadAll` sequence (connection +
   tasks in parallel, then worker board + timeline for the selected task) is
   unchanged; there is still no polling, timer, or auto-refresh.
8. **All Milestone 1–5 non-goals** — no code-diff/change-set/apply/reject/
   conflict UI, no worker-control or lifecycle-write controls, no shell/MCP/
   Coordinator/Gateway calls, no `services/runtime/src` imports (§9, §13).

`package.json` was **not** changed: command ids, the view id, settings, and
activation events are unchanged, and `main` remains `./out/extension.js`
(`src/extension.ts` keeps its location, so it still emits `out/extension.js`).

## 5. Runtime contracts preserved

Runtime HTTP stays isolated to `src/runtime/`. Paths are declared once, as
exported constants, in `runtime/endpoints.ts`; `DatacoreClient`
(`runtime/client.ts`) remains the only HTTP caller and the only place the
`Authorization: Bearer` header is built; guards live beside the types.

| Path constant (endpoints.ts) | Value | Method(s) | Canonical source |
| --- | --- | --- | --- |
| `HEALTH_PATH` | `/health` | GET (probe) | openapi.yaml |
| `READY_PATH` | `/ready` | GET (probe) | ready-status.json |
| `TASKS_PATH` | `/api/v1/tasks` | GET (list), POST (create) | task-start-request.json, RUNTIME_TASKS_PATH |
| `TASK_TEAM_STATE_PATH` | `/api/v1/task-team-state` | GET | task-team-state-response.json |
| `WORKER_SESSIONS_PATH` | `/api/v1/worker-sessions` | GET | worker-sessions-response.json |
| `SEARCH_PATH` | `/api/v1/search` | GET (retrieval=events) | openapi.yaml |

`/api/v1/events` remains a documented fallback from Milestone 5 and is **not**
wired; no `/api/v1/events` path string appears in the source (only comments
note the prohibition, see §9 grep 3). The create-task request body and all
query parameters are built exactly as before. Raw enum fields stay typed as
`string` (so a new Runtime value renders raw), and search `results[]` keep
their camelCase `eventId` with the `read_model` wrapper untyped.

## 6. Command / settings preservation

Ten commands, unchanged (ids and behavior); registered in `extension.ts`,
with the create/refresh handlers delegating to `commands/`:

| Command id | Behavior | Now lives in |
| --- | --- | --- |
| `datacore.openDashboard` | open the dashboard editor panel | `extension.ts` → `webview/dashboard.openDashboardPanel` |
| `datacore.showStatus` | re-probe + show state | `extension.ts` (+ `describe` helper) |
| `datacore.connectToRuntime` | re-probe; open Settings if unconfigured | `extension.ts` |
| `datacore.createTaskFromCurrentFile` | create task for the active file | `extension.ts` → `commands/create-task.runCreateTask` |
| `datacore.createTaskFromSelection` | create task for the selection | `extension.ts` → `commands/create-task.runCreateTask` |
| `datacore.refreshTasks` | reload all + report outcome | `extension.ts` → `commands/refresh.reloadAll` + `create-task.reportTaskOutcome` |
| `datacore.showTaskList` | focus view + reload list | `extension.ts` |
| `datacore.copyTaskId` | copy selected task id | `extension.ts` |
| `datacore.showWorkerBoard` | focus view + reload worker visibility | `extension.ts` |
| `datacore.showTimelineEvidence` | focus view + reload timeline/evidence | `extension.ts` |

Four settings, unchanged: `datacore.runtimeUrl`, `datacore.runtimeToken`,
`datacore.requestTimeoutMs`, `datacore.project`. No settings or commands were
added, removed, or renamed.

## 7. Webview section preservation

Seven sections, same order, same renderer surface (one `renderDashboardHtml`
for both the activity-bar view and the editor panel):

| # | Section | Renderer (new) |
| --- | --- | --- |
| 1 | Connection | `webview/sections/connection.ts` |
| 2 | Project | `webview/sections/project.ts` |
| 3 | Task List | `webview/sections/task-list.ts` |
| 4 | Task Detail | `webview/sections/task-detail.ts` |
| 5 | Worker Board | `webview/sections/worker-board.ts` |
| 6 | Timeline & Evidence | `webview/sections/timeline-evidence.ts` |
| 7 | Actions | `webview/sections/actions.ts` |

Strict CSP and the per-render nonce are unchanged (built in
`webview/dashboard.renderDashboardHtml` via `webview/html.nonce`); every
dynamic value is still HTML-escaped (`shared/escape.escapeHtml`); timeline
snippets are still FTS-`<mark>`-stripped in the controller before display.
Inbound webview messages remain limited to refresh / select / filter /
copyTaskId / createFile / createSelection (`webview/messages.ts`); no new
message types were added.

## 8. Validation command results

Run from `packages/vscode-extension/` unless noted:

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict | `bun run check` (`tsc --noEmit`) | PASS (exit 0) |
| Compile/emit | `bun run compile` (`tsc -p ./`) | PASS (exit 0) |
| Docs guard | `./scripts/check-docs.sh` (repo root) | `check-docs: OK` (exit 0) |
| Command count | `package.json` `contributes.commands` | 10 (unchanged); no settings change |

**Emitted JavaScript.** `find out -type f -name '*.js' | sort` returns 27
files mirroring the new `src/` tree (e.g. `out/runtime/client.js`,
`out/controllers/timeline-controller.js`, `out/webview/sections/connection.js`,
`out/extension.js`). The pre-refactor build emitted 8 flat files; the count
increased **by design** because the milestone splits the two monoliths into
smaller modules — TypeScript emits nested output that mirrors `src/`, and
`out/extension.js` (the `package.json` `main`) is still produced. The build
output was regenerated from a clean `out/` (`rm -rf out && bun run compile`);
`out/` was not hand-edited.

**Line-count check (no file over ~600 lines).** `find src -name '*.ts' -exec
wc -l {} \;` shows the largest modules are
`controllers/timeline-controller.ts` (423),
`controllers/task-controller.ts` (420),
`controllers/worker-board-controller.ts` (417), and `runtime/client.ts`
(414). None exceeds 600, so no per-file justification is required. The
former growth points — `dashboard-webview.ts` (872) and `datacore-client.ts`
(870) — no longer exist; the webview is now spread across `dashboard.ts`
(208) + `messages.ts` (84) + `styles.ts` (41) + `html.ts` (18) + seven
section files (11–163 each), and the client across `client.ts` (414) +
`types.ts` (250) + `guards.ts` (210) + `endpoints.ts` (41) + `errors.ts`
(37). The three ~420-line controllers were **moved, not split**: each is a
single cohesive view-model controller already well under the threshold, and
splitting them would have added indirection without a boundary benefit (a
judgment call, §11).

## 9. Audit grep results

All five instruction greps were run over `packages/vscode-extension/src`.

**Grep 1 — polling/timer/backoff**
`grep -rE "setInterval|startAutoRefresh|scheduleRefresh|refreshBackoffMs|2000|15000|1.25" src` → **no matches.** The only `setTimeout` in the package remains the Milestone 1 fetch-abort timer in `runtime/client.ts` (not a polling loop; not matched by this grep).

**Grep 2 — backend-internal imports**
`grep -rn "services/runtime/src" src` → **one match**, a comment in `runtime/client.ts` naming the prohibition; not an import.

**Grep 3 — Runtime paths**
`grep -rnE "/api/v1/(tasks|task-team-state|worker-sessions|search|events)" src` → the four path constants declared once each in `runtime/endpoints.ts` (`TASKS_PATH`, `TASK_TEAM_STATE_PATH`, `WORKER_SESSIONS_PATH`, `SEARCH_PATH`) plus doc comments (in `endpoints.ts`, `types.ts`, `client.ts`, `labels.ts`, and the three controllers). **No `/api/v1/events` path string** appears — the only `events` matches are comments stating it is a documented, unwired fallback. Paths are thus declared only at the Runtime client boundary, with comments allowed.

**Grep 4 — worker-control / lifecycle-write / shell residue**
`grep -rnE "child_process|exec\(|spawn\(|wake_worker|claim|release|resume|review|rework|approve|complete|close" src` → **benign matches only**, in these categories:

| Category | Examples | Why read-only |
| --- | --- | --- |
| Lease/session fields | `claimant_agent_id`, `claimed_at`, `resume_supported` (runtime/types.ts, guards.ts); `claimant`/`claimedAt`/`resumeSupported` (worker-board-controller.ts); "Lease claimant", "resume …" (worker-board section) | rendered raw |
| Status labels | `rework` ("Needs rework"), `completed` ("Finished") (shared/labels.ts) | task-status labels/filters |
| Session-state label | `closed` ("Closed") (shared/labels.ts) | worker-session state label |
| Event-type labels | `task_complete` ("Task finished"), `task_review_verdict` ("Review verdict") (shared/labels.ts) | raw type → label; raw type preserved |
| Review-verdict rendering | `reviewVerdict`/`reviewSource`/`reviewTimestamp`/`reviewEvidence`, "Latest review", "Review evidence" (timeline-controller.ts, worker-board-controller.ts, sections) | read-only evidence display |
| `preview` substring | `preview` field / `row.preview` (timeline-controller.ts, timeline-evidence.ts) | "preview" contains the substring "review" |
| Comment text | "completes …" (runtime/errors.ts); "never starts, stops, claims, releases, wakes, or resumes" (worker-board-controller.ts); "No worker-control, review/rework …" (messages.ts) | comments; the non-goals statements |

**Hard check:** `grep -rnE "child_process|require\(['\"]child_process|\.exec\(|\.spawn\(|execSync|spawnSync|wake_worker" src` → **nothing.** No shell or process execution and no worker-control call exists.

**Grep 5 — code-change UI residue**
`grep -rnE "diff|apply|reject|change.?set|conflict" src` → matches **only**: token-`rejected` error text in `runtime/errors.ts`, `runtime/client.ts`, and `controllers/status-controller.ts` (e.g. "Runtime rejected the token", "Runtime rejected the … query (HTTP 422)"); the word "differ" inside the `labelWithRaw` doc comment in `shared/format.ts` ("when they differ" contains "diff"); and the non-goals comment in `webview/messages.ts` ("diff/apply/reject/conflict"). No `diff`/`apply`/`change set`/`conflict` feature, and no `apply` helper (the renderer is `setWebviewHtml`, not `applyHtml`).

## 10. Manual `F5` status

**Pending — to be run by a human with a live Runtime.** No VS Code UI renders
in this headless environment. Because this is a refactor with no behavior
change and the TypeScript check, compile, and audit greps all pass, the risk
is low, but visual confirmation is still required for the definition of done.
Launch the Extension Development Host from `packages/vscode-extension/` and
confirm, per the instruction checklist:

1. all existing commands still appear;
2. Connection, Project, Task List, Task Detail, Worker Board, Timeline &
   Evidence, and Actions still render in order;
3. task list/detail still works;
4. Worker Board still works;
5. Timeline & Evidence still works after selecting a task;
6. Refresh still reloads connection, tasks, worker board, and timeline/
   evidence;
7. create-from-file and create-from-selection still work;
8. no token is shown;
9. there are no new worker controls, review/rework write controls, code-diff/
   apply/reject/conflict controls, or auto-refresh behavior.

The Milestone 3/4/5 `F5` checks remain in the same pending state for the same
reason (no live Runtime UI in this environment).

## 11. Judgment calls and deviations from the target structure

The target structure in the instruction doc is explicitly directional
("not mandatory line-for-line … Prefer a clear boundary over perfect
symmetry"). The following deviations were made and are justified here.

1. **Added `shared/config.ts` (not in the target's `shared/` list).** The
   settings → client-options resolver (`resolveDatacoreConfig`, `FQ_*`,
   `CONFIG_SECTION`, `ResolvedConfig`) is used by all four controllers and
   both command flows. Leaving it in `status-controller.ts` (its old home in
   `status.ts`) would force the other three controllers to import from a
   sibling controller — exactly the cross-controller coupling the ownership
   rules discourage. A dedicated shared module is the clear boundary; it also
   removed the pre-existing `"datacore"` literal duplication between the old
   `status.ts` and `extension.ts`. It imports only the `DatacoreClientOptions`
   **type** from `runtime/types` (type-only; no runtime coupling), and it
   needs `vscode`, so it cannot live under `runtime/` (which must stay
   VS-Code-free).
2. **`STATUS_VIEW_FOCUS` lives in `commands/create-task.ts`.** It is a
   command-flow constant used by the create flow and three `show*` command
   handlers. Keeping it in `commands/` keeps that layer independent of
   `webview/`; co-locating it with the provider `viewType` in
   `webview/dashboard.ts` would make `commands/` depend on `webview/`, a
   layering inversion.
3. **`webview/html.ts` holds only the leaf primitives (`nonce`, `row`); the
   document assembler `renderDashboardHtml` lives in `webview/dashboard.ts`.**
   Section renderers import `row` from `html.ts`, and `dashboard.ts` imports
   the sections, so `row` cannot live in `dashboard.ts` without a cycle.
   `html.ts` = primitives, `dashboard.ts` = assembler + the two providers.
4. **`reloadAll` lives in `commands/refresh.ts`** (as the target lists) and is
   imported by `extension.ts`, `webview/messages.ts`, and
   `webview/dashboard.ts`. This breaks the would-be `messages.ts` ↔
   `dashboard.ts` cycle: both need `reloadAll` and neither should own it.
5. **All raw → human label maps moved to `shared/labels.ts`,** including the
   worker liveness/session/wake maps and the event-type map that each
   currently has a single consumer (its controller). The boundary reason is
   one auditable home for every label vocabulary; the task-status label and
   filter constants genuinely have multiple consumers (the task controller
   and the task-list section), so the module is a real boundary, not a
   utility dumping ground.
6. **The three ~420-line controllers were moved, not split** (see §8). Each is
   a single cohesive view-model controller already well under the ~600-line
   soft limit; splitting them would add indirection without a boundary
   benefit. They remain candidates for a future split if a feature grows
   them.

Everything else follows the target shape: `runtime/{client,endpoints,errors,
types,guards}.ts`, `controllers/{status,task,worker-board,timeline}-
controller.ts`, `webview/{dashboard,messages,styles,html}.ts` +
`webview/sections/*`, `commands/{create-task,refresh}.ts`, and
`shared/{labels,format,escape}.ts`.

## 12. Known limitations / follow-ups

1. Team state is still read twice per refresh (the Worker Board and the
   Timeline controller each call `getTaskTeamState`). This is a pre-existing
   Milestone 5 trade-off, unchanged by this refactor; the read is
   single-sourced (one client method), but a future change could share one
   fetch across both controllers.
2. The token still lives in Settings in plain text; SecretStorage is a
   planned follow-up before packaging.
3. Manual `F5` visual confirmation is open (§10) and must be run against a
   live Runtime.
4. `runtime/types.ts` (250) and the three controllers (~420) are the
   next-largest modules; if future work grows them, they can split further
   along the same boundaries established here.

## 13. Features intentionally not implemented

This milestone added no product feature. The Milestone 5.1 non-goals remain
unimplemented:

1. code diff visibility
2. task-scoped change sets
3. conflict detection
4. apply/reject controls
5. review / rework / approve / complete / block / close write controls
6. worker start/stop/claim/release/wake/resume controls
7. new task lifecycle write APIs
8. memory search as a standalone user feature
9. local Runtime installer/start/stop helper
10. SecretStorage migration
11. marketplace packaging
12. background polling, timers, exponential backoff, or auto-refresh loops
13. direct Coordinator, Gateway, worker supervisor, shell-script, or MCP calls
14. imports from `services/runtime/src`

Every claim in this report is cross-checkable against the source tree under
`packages/vscode-extension/src/`, the package manifest, the docs under
`docs/product/vscode-extension/`, the validation output in §8, the grep
results in §9, or the Runtime event log (§14).

## 14. Runtime event used for tracking

Milestone 5.1 work was recorded with a single **`note`** event — deliberately
**not** a `task_start`, so the Coordinator does not treat developer work as
runnable (the Milestone 2 incident, where a bare `phase=implementation`
`task_start` was auto-dispatched and a worker edited the working tree). No
task was created for this milestone.

| Event | Type | Source | event_id |
| --- | --- | --- | --- |
| Milestone 5.1 refactor implementation/handoff record | `note` | `claude-desktop-local-20260514` | `019ef8f7-7d41-70fa-86c3-afbb808cfcde` |

This report is an audit/evidence artifact and is intentionally **not**
registered in `docs/documentation-map.md` (it is not an active authority
doc), consistent with the Milestone 5 report.
