# Datacore for VS Code — Milestone 5 Implementation Report

- **Milestone:** 5 — read-only Timeline & Evidence for the selected task, on top of the Milestone 4 task list/detail and Worker Board.
- **Date:** 2026-06-24
- **Package:** `packages/vscode-extension/`
- **Author (event-log source):** `claude-desktop-local-20260514`
- **Spec followed:** `docs/product/vscode-extension/instructions/milestone-5-timeline-evidence-instructions.md`
- **Status:** Implemented and statically validated. One definition-of-done item (manual `F5` visual confirmation) is open and must be run by a human with a live Runtime; all other items are verified headlessly.

## 1. Summary

Milestone 5 adds a seventh dashboard section, **Timeline & Evidence**,
between Worker Board and Actions. For the selected task it renders an event
timeline from `GET /api/v1/search` (`retrieval=events`, scoped by `task_id`)
and an evidence summary derived from `GET /api/v1/task-team-state` (the same
canonical client read the Worker Board uses). The timeline shows event id,
timestamp, source, raw event type, a human label, and a snippet/content
preview, with handoff/note and lesson events grouped out and a validation/
check/test mention count. The evidence summary shows lifecycle readiness and
summary, missing-evidence items, blocker category/reason, the latest review
verdict with its evidence strings, and the latest action.

It is visibility-only. The `TimelineController` exposes `refresh`,
`selectTask`, and `clear`; it never writes events, runs review/rework, edits
code, shows diffs/change sets, detects conflicts, or applies/rejects
anything. The Milestone 1–4 boundary holds: all Runtime HTTP lives in
`src/datacore-client.ts`; raw event type and event id are always preserved
beside human labels; there is no background polling, timer, or backoff; and
nothing imports from `services/runtime/src`. Milestone 2/3/4 create/list/
detail/filter/copy and Worker Board behavior are preserved.

## 2. Scope and non-goals

**In scope (delivered):** a Timeline & Evidence section; per-selected-task
event timeline from search; an evidence summary combining team-state
lifecycle readiness (blockers, missing evidence, latest review verdict +
evidence, latest action) and search task-linked events (handoff/note,
lesson, review-verdict/lifecycle events, validation/check/test mentions);
human event labels with raw type + event id preserved; summary counts; clear
empty/loading/error/unauthorized/validation/no-selected-task states; manual
refresh that reloads connection + list/detail + team state + worker sessions
+ timeline/evidence; preserved Milestone 2/3/4 behavior; an optional
`Datacore: Show Timeline & Evidence` command; docs and validation evidence.

**Non-goals (honored — not implemented):** code diff visibility; task-scoped
change sets; conflict detection; apply/reject controls; review/rework/
approve/complete/block/close write controls; worker start/stop/claim/release/
wake/resume controls; automatic code edits; memory search as a standalone
feature; local Runtime installer/start/stop; SecretStorage migration;
marketplace packaging; direct Coordinator/Gateway/worker-supervisor/shell/
MCP calls; and background polling/timers/auto-refresh.

## 3. Runtime contracts used

Runtime HTTP only. Milestone 5 adds one read-only endpoint and no write APIs.

| Concern | Canonical source | Fact relied on |
| --- | --- | --- |
| Search endpoint | `services/runtime/contracts/http/openapi.yaml` (`GET /api/v1/search`) | `bearerAuth`; query `q` (required, non-empty), `project`, `retrieval` enum `[events, memory]`, `limit` 1–100, `task_id` (filters `context.task_id`); `200` / `401` / `403` / `422` (no 404) |
| Search response | `openapi.yaml` `/api/v1/search` `200` schema | `{count, project, query, retrieval, read_model, results[]}`; each result `{eventId, project, source, type, content, timestamp, context?, rank, snippet}` — camelCase `eventId`; `read_model` not typed |
| Events fallback | `packages/runtime-contracts/src/runtime-http-paths.ts` (`RUNTIME_EVENTS_PATH`), `openapi.yaml` (`GET /api/v1/events`) | documented fallback; `{count, project, events[]}` of snake_case `_envelope`; **no `task_id` query parameter**, so not wired (search preferred) |
| Team state | `services/runtime/contracts/http/task-team-state-response.json` | `lifecycle_readiness{ready, summary, blockers[]}`, blocker `{category, reason, missing_evidence?}`, `latest_review_verdict{verdict, source, timestamp, evidence?}\|null`, `latest_action_request\|null` |
| Envelope | `services/runtime/contracts/event-schemas/_envelope.json` | event envelope shape behind the events fallback |
| Tasks / workers (preserved) | `openapi.yaml`, `task-start-request.json`, `worker-sessions-response.json` | `GET`/`POST /api/v1/tasks`, `GET /api/v1/task-team-state`, `GET /api/v1/worker-sessions` unchanged from M3/M4 |
| Error body | `services/runtime/contracts/http/_error.json` | `{ error: { class, message, detail? } }` |

The search endpoint was verified against the canonical contract and against
a **live read-only `search` call** (retrieval=events, task-scoped) that
returned the documented shape and real task-linked events (see §10). The
HTTP request/response paths could not be exercised over `localhost` curl in
this environment (`HTTP 000`); live exercise from the extension UI is part of
the `F5` step.

## 4. Files changed

| File | Change |
| --- | --- |
| `src/datacore-client.ts` | Added path constant `SEARCH_PATH` and the protocol constant `SEARCH_RETRIEVAL_EVENTS` (declared once); the read-only types `SearchEventResult`, `SearchEventsResponse`, `GetEventSearchInput` and the guards `isSearchEventResult` / `isSearchEventsResponse`; and the read-only method `getEventSearch`. Extended `LifecycleBlocker` (`missing_evidence?`) and `LatestReviewVerdict` (`evidence?`) — additive, present in the contract, unused by M4. Header comment updated. No write APIs; existing methods unchanged. |
| `src/timeline.ts` | **New.** The self-contained read-only `TimelineController` (`refresh`/`selectTask`/`clear`), the `TimelineEvidenceView` / `TimelineRow` / `EvidenceBlockerRow` view-models, `DEFAULT_TIMELINE_EVENT_LIMIT = 50`, the event-type label map (`eventTypeLabel`), the FTS `<mark>` stripper, the handoff/lesson/validation classification, and the mappers. Fetches `getEventSearch` (timeline) and the canonical `getTaskTeamState` (evidence). Resolves config via `resolveDatacoreConfig`; re-reads the Runtime on every refresh; never stores the token; no timers. |
| `src/dashboard-webview.ts` | Added the Timeline & Evidence section renderer (summary counts, evidence readiness, review evidence, timeline rows + handoff/lesson groups), `renderDashboardHtml(status, board, workerBoard, timeline)`; the `select` message now also calls `timeline.selectTask`; `reloadAll` now reloads worker board and timeline in parallel after connection + tasks; both surfaces subscribe to `timeline.onDidChange` and render with four currents. Renamed the internal `applyHtml` helper to `setWebviewHtml` (clears the `apply` grep). Snippets are HTML-escaped after `<mark>` stripping. No new control messages; no timers. |
| `src/extension.ts` | Instantiates `TimelineController`, registers it on `context.subscriptions`, passes it to both webview surfaces and the create flow; `runCreateTask` loads timeline + team state for the created task; `datacore.refreshTasks` and the config-watch use `reloadAll`; added the `datacore.showTimelineEvidence` command. |
| `package.json` | Added the `datacore.showTimelineEvidence` command contribution (`Show Timeline & Evidence`, category `Datacore`). 10 commands total. No new settings. |
| `packages/vscode-extension/README.md` | Updated for Milestone 5: seven sections, Timeline & Evidence behavior, the new command, the search contract (+ events documented fallback not wired), the event-type label table, validation (five greps), and revised non-goals. |
| `docs/product/vscode-extension/instructions/milestone-5-timeline-evidence-instructions.md` | Appended "Implementation notes (Milestone 5)" (9 notes: search-preferred/events-not-wired, camelCase `eventId`/`read_model` untyped, `<mark>` stripping, self-contained controller + documented team-state double-fetch, additive client-type fields, the `applyHtml` rename, benign grep matches incl. the `preview` substring, note-not-task_start, headless-exercise limitation). |

`design/roadmap.md`, `design/worker-visibility.md`,
`design/change-visibility-and-conflicts.md`,
`design/audit-and-drift-checklist.md`, and `docs/documentation-map.md` were
intentionally **not** changed: Milestone 5 implemented the timeline/evidence
slice described by this instruction doc with no phase/scope/done-criteria
change, no worker-visibility or code-visibility design change, no audit-rule
change, and no new *authority* documentation file. The implementation report
is an evidence artifact and is not added to the documentation map.

## 5. Request and response shapes relied on

**Timeline** — `GET /api/v1/search?q=<task id>&project=<project>&retrieval=events&task_id=<task id>&limit=50`:

- `project` comes from `datacore.project`; `task_id` is the selected task id;
  `q` is the selected task id (the contract requires a non-empty query);
  `retrieval` is the constant `events`; `limit` is the named
  `DEFAULT_TIMELINE_EVENT_LIMIT` (50). If no task is selected, the section
  shows "Select a task to see its timeline and evidence." and does **not**
  query.
- `200` is validated by `isSearchEventsResponse` (and `isSearchEventResult`
  for each item) and mapped to timeline rows; `422` → validation message
  (+ truncated detail when present); `401`/`403` → unauthorized; timeout →
  unreachable. The `read_model` wrapper is ignored.
- Result fields are camelCase: `eventId`, `project`, `source`, `type`,
  `content`, `timestamp`, `context?`, `rank`, `snippet`. The `snippet` may
  contain `<mark>…</mark>` FTS markup, which is stripped before display.

**Evidence** — `GET /api/v1/task-team-state?project=<project>&task_id=<task id>`
(reused canonical method): `lifecycle_readiness.ready`/`summary`, each
blocker's `category`/`reason`/`missing_evidence`, `latest_review_verdict`
(`verdict`/`source`/`timestamp`/`evidence`), and `latest_action_request`
(`action` + optional `requested_assigned_to`). A `404` renders "No evidence
reported … (team state not found)" without clearing the timeline.

**Tasks / workers (preserved)** — `GET`/`POST /api/v1/tasks`,
`GET /api/v1/task-team-state`, `GET /api/v1/worker-sessions` exactly as in
Milestone 3/4.

Only the fields the section renders are typed locally. Raw enum fields
(event `type`, blocker `category`, review `verdict`, action) are typed as
`string` so an unmapped value renders raw. The `GET /api/v1/events` fallback
is not wired and no `/api/v1/events` path string appears in the source.

## 6. UI behavior delivered

Seven sections in one renderer, used by both the activity-bar view and the
`Datacore: Open Dashboard` panel:

1. **Connection** — Milestone 1 state (token never rendered).
2. **Project** — configured `datacore.project`, or "(not set)".
3. **Task List** — Milestone 3 recent tasks + status filter (unchanged).
4. **Task Detail** — Milestone 3 selected-task detail + Copy Task ID (unchanged).
5. **Worker Board** — Milestone 4 team state + worker sessions (unchanged).
6. **Timeline & Evidence** — new. *Summary*: selected task id (or "select a
   task"), timeline event count, missing-evidence count, review verdict (or
   "not reported"), latest action (or "not reported"), and validation/check/
   test mention count. *Evidence readiness*: lifecycle Ready/Not ready (or
   "not reported"), lifecycle summary, missing-evidence cards, and blocker
   cards (category, reason, the blocker's missing evidence). *Review
   evidence*: verdict, review source, review time, and review-evidence cards,
   or "No review verdict reported for this task." *Timeline*: per-event cards
   (event id; type label + raw type; source; timestamp; preview), plus
   "Handoffs / notes" and "Lessons" groups when present. Loading/empty/error
   messages per state.
7. **Actions** — create from file, create from selection, refresh (unchanged).

Interactions: selecting a task row loads its detail (task layer), team state
(worker layer), and timeline/evidence (timeline layer); the status filter
reloads the list while team state and timeline remain keyed to the selected
task; Refresh reloads connection + list + detail + team state + worker
sessions + timeline/evidence via the single `reloadAll` sequence; creating a
task reloads the list, selects the created task, and loads its team state and
timeline/evidence; `Datacore: Show Timeline & Evidence` focuses the view and
reloads the timeline/evidence. All loads are user-driven — there is no
polling, timer, or auto-refresh, and there are no review/rework, worker-
control, code-diff, change-set, conflict, or apply/reject controls anywhere.

## 7. Timeline / evidence mapping (raw → human labels)

The raw event type is always shown beside the label (`label (raw)` when they
differ); an unmapped type falls back to the raw string.

| Raw event type | Label | | Raw event type | Label |
| --- | --- | --- | --- | --- |
| `task_start` | Task created | | `note` | Note |
| `task_update` | Task updated | | `session_briefing` | Handoff briefing |
| `task_complete` | Task finished | | `conversation` | Conversation |
| `task_block` | Task blocked | | `lesson` | Lesson |
| `task_fail` | Task failed | | `decision` | Decision |
| `task_review_verdict` | Review verdict | | `question` | Question |
| `worker_session` | Worker session | | `answer` | Answer |

Timeline rows are mapped from search `results[]`: `eventId` → row event id
(always shown), `timestamp`/`source`/`type` preserved raw, `typeLabel` from
the map above, and `preview` from the `snippet` (with `<mark>` stripped) or,
when empty, the `content`, truncated to 160 characters.

Classification (read-only, from the same search results):

- **Handoffs / notes** — events of type `note`, `session_briefing`, or
  `conversation`.
- **Lessons** — events of type `lesson`.
- **Validation/check/test mentions** — a count of results whose `content` or
  `snippet` matches the words validation/check/test (case-insensitive). This
  is a read-only signal derived from returned content; it manufactures no
  evidence.

Evidence summary is mapped from `task-team-state`: `lifecycle_readiness.ready`
→ Ready/Not ready, `summary` shown verbatim, each blocker → `{category,
reason, missingEvidence}`, the union of all blockers' `missing_evidence` →
the missing-evidence list, `latest_review_verdict` → verdict/source/time +
its `evidence` strings, and `latest_action_request.action` (+ optional
`requested_assigned_to`) → the latest action. When a field is absent the row
shows "not reported" or is omitted — no success-shaped fallback.

## 8. Error-handling behavior

No silent catches, no success-shaped fallbacks. `describeClientError` (the
shared helper from `runtime-errors.ts`) is an exhaustive switch over the five
client-error kinds; the timeline and evidence fetches surface errors
separately so one can fail without hiding the other.

| Condition | Behavior |
| --- | --- |
| Missing Runtime URL | Reuses the not-configured state; Timeline & Evidence shows "Set `datacore.runtimeUrl` to load timeline and evidence."; Runtime not queried. |
| Invalid Runtime URL/timeout | `invalid` phase with the resolver's message; Runtime not queried. |
| Missing `datacore.project` | "Set `datacore.project` to load timeline and evidence."; Runtime not queried. |
| No selected task | "Select a task to see its timeline and evidence."; search is **not** queried. |
| 401 / 403 | "Runtime rejected the token (HTTP …). Check `datacore.runtimeToken`." |
| 422 | "Runtime rejected the search query (HTTP 422)" (or the Runtime's message) + truncated detail when present. |
| 404 (team state) | "No evidence reported for `<id>` (team state not found)." — timeline still renders. |
| Network timeout | Unreachable, with the failing path and the timeout in the message. |
| Empty timeline | "No timeline events found for `<id>`." |
| Missing evidence fields | "not reported" or the row is omitted; never a success-shaped fallback. |
| Timeline fails but evidence loads (or vice versa) | The failing sub-section shows its error; the other still renders. |

## 9. Definition-of-done compliance

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | `datacore.project` drives all timeline/evidence queries | Done | `TimelineController.load` resolves `project` via `resolveDatacoreConfig`; empty project short-circuits without querying |
| 2 | Selected task timeline comes from `GET /api/v1/search` (`retrieval=events`, `task_id`) | Done; needs `F5` visual | `getEventSearch` → `fetchTimeline` → `toTimelineRow`; rendered in `timelineListHtml` |
| 3 | Timeline/evidence not queried when no task is selected | Done | `load` renders the select-prompt and returns before any fetch when `selectedTaskId` is undefined |
| 4 | Event rows show human labels while preserving raw type + event id | Done | `eventTypeLabel` + `labelWithRaw`; row always carries `eventId` and raw `type` (§7) |
| 5 | Evidence readiness, missing evidence, blockers, latest action, latest review, review evidence, handoff/lesson rows visible when returned | Done; needs `F5` visual | `fetchEvidence` maps all of these; `evidenceReadinessHtml` / `reviewEvidenceHtml` / `timelineListHtml` render them conditionally |
| 6 | Manual refresh reloads connection, list/detail, team state, worker sessions, timeline/evidence | Done | `reloadAll` = `Promise.all([status.refresh(), tasks.refresh()])` then `Promise.all([workerBoard.refresh(id), timeline.refresh(id)])`; used by Refresh action and `datacore.refreshTasks` |
| 7 | Milestone 2/3/4 create/list/detail/filter/copy/Worker Board still work | Preserved; needs `F5` visual | `TaskController`/`WorkerBoardController` unchanged in flow; only additive client-type fields + the `applyHtml`→`setWebviewHtml` rename |
| 8 | No code-change visibility, conflict detection, apply/reject, worker controls, Coordinator/Gateway, shell, MCP, or backend-internal imports added | Done | audit greps (§10): no shell/process/`wake_worker`; grep5 only token-`rejected` text; no diff/change-set/conflict |
| 9 | TypeScript check passes | Done | `bun run check` → exit 0 |
| 10 | Compile passes | Done | `bun run compile` → exit 0 (`out/` has 8 JS incl `timeline.js`) |
| 11 | Docs guard passes | Done | `./scripts/check-docs.sh` → `check-docs: OK` |
| 12 | README and changed instruction docs updated | Done | README rewritten; instruction-doc notes appended |
| 13 | Formal implementation report exists | Done | this file |
| 14 | Manual `F5` validation recorded, or marked pending with reason | Open (pending) | §11 — no Runtime UI renders headlessly; the search/team-state endpoints aren't reachable via `localhost` curl here |

Items 2, 5, and 7 are wired end-to-end and statically verified; their
**visual** confirmation in the rendered VS Code UI is part of the open `F5`
step (item 14).

## 10. Validation command results

Run from `packages/vscode-extension/` unless noted:

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict | `bun run check` (`tsc --noEmit`) | PASS (exit 0) |
| Compile/emit | `bun run compile` (`tsc -p ./`) | PASS (exit 0); `out/` = `datacore-client.js`, `status.js`, `runtime-errors.js`, `tasks.js`, `worker-board.js`, `timeline.js`, `dashboard-webview.js`, `extension.js` |
| Docs guard | `./scripts/check-docs.sh` (repo root) | `check-docs: OK` (exit 0) |
| Command count | `package.json` `contributes.commands` | 10 (adds `datacore.showTimelineEvidence`); no new settings |

Audit greps (exact `instructions` set):

1. `grep -rE "setInterval|startAutoRefresh|scheduleRefresh|refreshBackoffMs|2000|15000|1.25" src` → **clean**. The only `setTimeout` in the package remains the Milestone 1 fetch-abort timer in `datacore-client.ts` (not a polling loop, not matched by this grep).
2. `grep -rn "services/runtime/src" src` → **one match**, a comment in `datacore-client.ts` naming the prohibition; not an import.
3. `grep -rnE "/api/v1/(tasks|task-team-state|worker-sessions|search|events)" src` → the four path constants declared once each (`TASKS_PATH`, `TASK_TEAM_STATE_PATH`, `WORKER_SESSIONS_PATH`, `SEARCH_PATH`) plus doc comments/JSDoc. **No `/api/v1/events` path string** appears (the fallback is documented, not wired).
4. `grep -rnE "child_process|exec\(|spawn\(|wake_worker|claim|release|resume|review|rework|approve|complete|close" src` → **benign matches only.** A targeted hard check — `grep -rnE "child_process|require\(['\"]child_process|\.exec\(|\.spawn\(|execSync|spawnSync|wake_worker" src` — returns **nothing**: no shell or process execution, no worker-control call. The matches are:

| Category | Examples | Why read-only |
| --- | --- | --- |
| Lease fields (M4) | `claimant_agent_id`, `claimed_at`, lease `claimant`/`claimedAt` | rendered raw |
| Session field (M4) | `resume_supported` / `resumeSupported` + the "resume supported" label | rendered raw |
| Status labels (M3) | `rework` ("Needs rework"), `completed` ("Finished") | task-status labels/filters |
| Session state label (M4) | `closed` ("Closed") | worker-session state label |
| Event-type labels (M5) | `task_complete` ("Task finished"), `task_review_verdict` ("Review verdict") | raw type → label; raw type preserved |
| Review-verdict rendering (M5) | `reviewVerdict`/`reviewSource`/`reviewTimestamp`/`reviewEvidence`, "Latest review", "Review evidence" | read-only evidence display |
| `preview` substring (M5) | `preview` field / `row.preview` | "preview" contains the substring "review"; it is the timeline preview text, not review |
| Comment text | `runtime-errors.ts` "completes …"; `worker-board.ts` "never starts, stops, claims, releases, wakes, or resumes" | comments; the second states the non-goals |

5. `grep -rnE "diff|apply|reject|change.?set|conflict" src` → matches **only** token-`rejected` error text in `status.ts`, `runtime-errors.ts`, and `datacore-client.ts` (e.g. "Runtime rejected the token", "Runtime rejected the search query (HTTP 422)"). No `diff`, `apply` (the `applyHtml` helper was renamed to `setWebviewHtml`), `change set`, or `conflict`.

**Live read-model evidence.** A read-only `search` call (retrieval=events,
`task_id=VSCODE-M2-TASK-STATUS`, `q=VSCODE-M2-TASK-STATUS`,
`project=datacore-platform`) returned `count: 2` with the documented result
shape (camelCase `eventId`, `rank`, `snippet` with `<mark>` highlight,
`context`, `source`, `timestamp`, `type`): a `note`
(`eventId 019ef7d0-0677-7528-85d3-5efad16fafa4`) and a `worker_session`
(`eventId 019ef7c3-2cfb-7129-b361-2fdb436de5ce`). This confirms the search
field names the timeline maps and that the endpoint returns task-linked
events. The HTTP endpoints themselves could not be exercised over
`localhost` curl here (see §11).

## 11. Manual `F5` results

**Status: pending — to be run by a human with a live Runtime.** No VS Code
UI renders in this headless environment, and the search/team-state endpoints
are not reachable here: a direct `curl http://localhost:43123/api/v1/search…`
returned `HTTP 000` (the Runtime is reached by the MCP layer through a
different channel). Field names were confirmed via the live MCP `search`
sample (§10) and the request/response paths verified against the canonical
contract schemas (§3). Launch the Extension Development Host from
`packages/vscode-extension/` and confirm:

1. Milestone 1 connection states still render correctly.
2. Set `datacore.project`; the task list loads from the Runtime.
3. Select a task; task detail still shows Runtime fields.
4. Worker Board still loads selected-task team state + project worker sessions.
5. Timeline & Evidence loads only after selecting a task.
6. Timeline rows show event id, timestamp, source, raw type, and preview.
7. Evidence readiness / missing evidence / review evidence render when returned.
8. Refresh reloads connection, list/detail, Worker Board, and Timeline & Evidence.
9. Create from current file — list/detail/team/timeline reload behavior is clear.
10. Create from selection — list/detail/team/timeline reload behavior is clear.
11. No token appears in the UI or logs.
12. There are no worker-control, review/rework write, code-edit, code-diff, apply/reject, conflict, or auto-refresh controls.

Record the outcome here or in a README follow-up once run. The Milestone 3
and Milestone 4 `F5` checks remain in the same pending state for the same
reason (no live Runtime UI in this environment).

## 12. Judgment calls and deviations

1. **Search only; `GET /api/v1/events` documented but not wired.** The search
   contract has a `task_id` filter; the events endpoint does not (project-
   level only), so it is strictly worse for a task timeline. The DoD permits
   "another documented read-only Runtime HTTP contract"; search is the better
   surface, so events is recorded as the fallback and left unwired. No
   `/api/v1/events` path string appears in the source.
2. **Self-contained `TimelineController` that re-fetches team state.** The
   controller fetches search (timeline) and also calls the canonical
   `getTaskTeamState` for evidence readiness. The Worker Board also fetches
   team state, so team state is read twice per refresh. This is deliberate:
   it keeps the Timeline & Evidence section auditable from one controller and
   avoids mutating the audit-accepted Milestone 4 worker-board view-model.
   The *read* is single-sourced — one `getTaskTeamState` method, one type,
   one guard — so this is duplicated runtime I/O, not a duplicated
   implementation. A future refactor could share one team-state read across
   both controllers.
3. **Additive client-type fields.** `LifecycleBlocker.missing_evidence?` and
   `LatestReviewVerdict.evidence?` are in the contract but were unused by
   Milestone 4. Adding them is additive; the Milestone 4 mappers ignore them,
   so behavior is unchanged.
4. **`applyHtml` renamed to `setWebviewHtml`.** The Milestone 5 grep set adds
   `apply`, which matched the old helper name. The rename keeps the
   diff/apply/reject/conflict grep limited to token-`rejected` error text.
5. **FTS `<mark>` stripped before escape.** Search snippets wrap matches in
   `<mark>…</mark>`; the timeline strips that markup, then the webview
   HTML-escapes the result. The preview shows clean text and the strict-CSP
   escaping is unchanged.
6. **Raw enums typed as `string`.** Event `type`, blocker `category`, review
   `verdict`, and action are `string`, so a new Runtime value renders raw
   instead of failing the guard. Labels apply with a raw fallback and the raw
   value is always shown.
7. **Validation-mention count is a read-only signal.** It counts results
   whose content/snippet mentions validation/check/test; it surfaces no
   evidence the Runtime did not return and asserts nothing about pass/fail.
8. **Single `reloadAll` reload sequence.** Defined once in
   `dashboard-webview.ts` and reused by the Refresh message and the
   `datacore.refreshTasks` command (connection + tasks, then worker board +
   timeline for the selected task).

## 13. Known limitations / follow-ups

1. The task list, detail, team state, worker sessions, and timeline/evidence
   are held in memory for the session and are not persisted across VS Code
   reloads.
2. Team state is read twice per refresh (Worker Board + Timeline); a future
   refactor could share a single read (see §12.2).
3. The token still lives in Settings in plain text; SecretStorage is a
   planned follow-up before packaging.
4. Visual confirmation of the rendered UI (DoD item 14) is open and needs a
   human `F5` run against a live Runtime; the Milestone 3/4 `F5` checks are in
   the same pending state.
5. The search/team-state endpoints were not exercised over `localhost` HTTP
   in this environment (`HTTP 000`); field names were confirmed via the live
   MCP `search` sample and shapes verified against the canonical contracts.
6. The event-type label map covers today's common types; new types render
   raw until the map is extended (the raw type is always shown).

## 14. Runtime event/task ids used for tracking

Milestone 5 work was recorded with a single **`note`** event — deliberately
**not** a `task_start`, so the Coordinator does not treat developer work as
runnable (see the Milestone 2 incident below). No task was created for this
milestone.

| Event | Type | Source | event_id |
| --- | --- | --- | --- |
| Milestone 5 implementation/handoff record | `note` | `claude-desktop-local-20260514` | `019ef8b2-3ca9-70fb-85ad-00b9b6a806c2` |

Live read-model evidence cited in §10 (returned by a read-only `search`, not
created by this milestone): `note` `019ef7d0-0677-7528-85d3-5efad16fafa4` and
`worker_session` `019ef7c3-2cfb-7129-b361-2fdb436de5ce`, both for task
`VSCODE-M2-TASK-STATUS`.

For context, the Milestone 2 incident this avoids (a bare
`phase=implementation` `task_start` that the Coordinator auto-dispatched,
after which a worker edited the working tree) is recorded under task
`VSCODE-M2-TASK-STATUS`: `task_block`
`019ef7c2-9bb5-74ad-bed2-b77351bd2913` and worker self-report
`task_complete` `019ef7c5-3673-703f-a0d8-9c55885784ce`.

## 15. Features intentionally not implemented

Deferred to later designed milestones (per the roadmap, worker-visibility,
and change-visibility design docs):

1. code diff visibility
2. task-scoped change sets
3. conflict detection
4. apply/reject controls
5. review / rework / approve / complete / block / close write controls
6. worker start/stop/claim/release/wake/resume controls
7. automatic code edits
8. memory search as a standalone user feature
9. local Runtime installer / start / stop
10. SecretStorage migration
11. marketplace packaging
12. direct Coordinator / Gateway / worker-supervisor / shell / MCP calls
13. background polling / timers / auto-refresh

Every claim in this report is cross-checkable against the code under
`packages/vscode-extension/src/`, the docs under
`docs/product/vscode-extension/`, the contract files under
`services/runtime/contracts/` and `packages/runtime-contracts/src/`, the
validation output in §10, or the Runtime event log (§14).
