# Datacore for VS Code Milestone 5 Instructions

Last updated: 2026-06-24

## Development rule

Follow **roadmap -> milestone design -> implementation -> validation -> implementation report**.

Before writing code, read:

1. `docs/product/vscode-extension/design/roadmap.md`
2. `docs/product/vscode-extension/design/audit-and-drift-checklist.md`
3. `docs/product/vscode-extension/design/worker-visibility.md`
4. `docs/product/vscode-extension/design/change-visibility-and-conflicts.md`
5. `docs/product/vscode-extension/instructions/milestone-4-worker-visibility-instructions.md`
6. `docs/product/vscode-extension/reports/milestone-4-implementation-report.md`
7. this milestone instruction doc

Implement only the Milestone 5 scope in this document. Do not add code diff visibility, change sets, conflict detection, apply/reject controls, review/rework write controls, worker controls, chat behavior, local Runtime start/stop, direct Coordinator/Gateway calls, shell execution, MCP calls, or backend-internal imports.

If implementation reveals a missing design decision, update the relevant Markdown design or instruction doc first, then implement the documented behavior.

## Audit verdict on Milestone 4

Milestone 4 is audit-accepted for code and docs. The remaining open item is manual VS Code `F5` visual validation and live exercise of the two new worker endpoints from the extension UI.

The implementation report records the facts:

```text
docs/product/vscode-extension/reports/milestone-4-implementation-report.md
```

Before starting Milestone 5, verify the current baseline still passes:

```bash
cd packages/vscode-extension && bun run check
cd packages/vscode-extension && bun run compile
./scripts/check-docs.sh
```

If the Milestone 3 or Milestone 4 `F5` check has not been completed, run it before or during Milestone 5 and record the result in the Milestone 5 handoff/report. Do not mark Milestone 5 fully done without recording the current `F5` status.

## Purpose of Milestone 5

Add the first **timeline and evidence visibility** slice on top of the Milestone 4 task list/detail and Worker Board.

User outcome:

> The user can select a task and inspect what happened, what evidence exists, what is missing, and what review or handoff signals are available without reading raw Runtime logs.

This is a read-only trust/proof slice. It summarizes Runtime-owned event and evidence state; it does not implement code diffs, change sets, conflict resolution, review/rework actions, or apply/reject controls.

## In scope

Milestone 5 must deliver:

1. A **Timeline & Evidence** section in the existing Datacore dashboard.
2. Per-selected-task event timeline from Runtime search/read surfaces.
3. Evidence summary for the selected task:
   - required evidence when available from lifecycle blockers or task/team state
   - missing evidence when available from lifecycle blockers
   - latest review verdict evidence when present
   - latest action request when present
   - handoff notes and lessons when returned by Runtime search
   - validation/check/test mentions when returned by task-linked events
4. Human-friendly event grouping while preserving raw event type, source, timestamp, and event id.
5. Manual refresh that reloads connection, task list/detail, selected task team state, worker sessions, and selected task timeline/evidence.
6. Clear empty, loading, error, unauthorized, validation, and no-selected-task states.
7. Preservation of Milestone 2/3/4 task creation, task list, task detail, status filter, refresh, copy-task-id, and Worker Board behavior.
8. Documentation updates and validation evidence.

## Non-goals

Do not implement:

1. code diff visibility
2. task-scoped change sets
3. conflict detection
4. apply/reject controls
5. review, rework, approve, complete, block, or close write controls
6. worker start/stop/claim/release/wake/resume controls
7. automatic code edits
8. memory search as a standalone user feature
9. local Runtime installer/start/stop helper
10. SecretStorage migration
11. marketplace packaging
12. direct Coordinator, Gateway, worker supervisor, shell-script, or MCP calls
13. background polling, timers, exponential backoff, or auto-refresh loops

These are future milestones and must be designed separately.

## Required architecture

Continue the Milestone 1-4 pattern:

1. All Runtime HTTP calls stay in `src/datacore-client.ts` or a small client module imported by it.
2. UI surfaces render Runtime timeline/evidence views; they do not own lifecycle truth.
3. Timeline/evidence state may be cached in memory only for display, but every refresh must re-read Runtime.
4. Do not import implementation files from `services/runtime/src`.
5. Do not call Coordinator, Gateway, worker supervisors, local shell scripts, or MCP.
6. Keep paths and response types isolated at the Runtime-client boundary so generated contract types can replace local types later.
7. Preserve the Rust-ready contract-first boundary. Future Rust replay/projection/evidence components must be able to emit the same Runtime-compatible event/evidence state without a new VS Code UI model.

## Runtime APIs to use

Use Runtime HTTP only.

Existing Milestone 3/4 APIs remain in use:

```text
GET /api/v1/tasks
POST /api/v1/tasks
GET /api/v1/task-team-state
GET /api/v1/worker-sessions
```

Milestone 5 may add these read-only Runtime APIs:

```text
GET /api/v1/search?q=<query>&project=<project>&retrieval=events&task_id=<task_id>&limit=<limit>
GET /api/v1/events?project=<project>&limit=<limit>&type=<type>
```

Prefer `GET /api/v1/search` with `retrieval=events` and `task_id=<selected task id>` for selected-task timeline/evidence because the search contract has an explicit `task_id` filter. Use `GET /api/v1/events` only for small, recent, project-level fallback reads when needed and documented; it has no `task_id` query parameter.

Do not add new write APIs in Milestone 5.

Canonical contract anchors:

```text
services/runtime/contracts/http/openapi.yaml
services/runtime/contracts/http/_task-event.json
services/runtime/contracts/event-schemas/_envelope.json
services/runtime/contracts/http/task-team-state-response.json
packages/runtime-contracts/src/runtime-http-paths.ts
packages/runtime-contracts/src/runtime-client-contracts.ts
```

### Read selected task timeline

Query by explicit project and selected task:

```text
GET /api/v1/search?q=<selected-task-id>&project=<project>&retrieval=events&task_id=<selected-task-id>&limit=<limit>
```

Requirements:

1. `project` comes from `datacore.project`.
2. `task_id` comes from the selected task in the Runtime-backed task list/detail view.
3. `q` must be non-empty. Use the selected task id as the default query for task timeline reads.
4. Default `limit` should be small and named in code, for example `DEFAULT_TIMELINE_EVENT_LIMIT = 50`.
5. If no task is selected, show a clear "select a task to see timeline and evidence" message and do not query timeline/evidence.
6. If `datacore.project` is empty, show a configuration state and do not query Runtime.
7. Preserve raw event fields such as `eventId`, `type`, `source`, `timestamp`, `content`, `context`, `rank`, and `snippet` when present.
8. Human labels may be shown, but raw event type and event id must remain visible.

### Summarize evidence

Evidence summary is read-only and may combine:

1. `GET /api/v1/task-team-state` lifecycle readiness:
   - blocker category
   - blocker reason
   - `missing_evidence` when present
   - latest review verdict
   - latest review evidence list
   - latest action request
2. `GET /api/v1/search` task-linked events:
   - `note` / handoff-like events
   - `lesson` events
   - review verdict events
   - task block/complete/fail/rework events
   - validation/check/test evidence mentioned in content or context

Do not infer evidence that Runtime did not return. If evidence is not present in the response, show "not reported" or omit the row; do not manufacture success.

## UI scope

Extend the existing dashboard/activity-bar webview. Keep the UI simple and auditable.

Required sections after Milestone 5:

1. **Connection** - existing Milestone 1 status.
2. **Project** - configured `datacore.project`.
3. **Task List** - existing Milestone 3 recent tasks for the project.
4. **Task Detail** - existing Milestone 3 selected task details.
5. **Worker Board** - existing Milestone 4 project worker-session snapshots and selected-task team state.
6. **Timeline & Evidence** - new selected-task timeline/evidence view.
7. **Actions** - create task from current file, create task from selection, refresh.

Timeline & Evidence must show:

1. selected task id, or "select a task"
2. summary counts:
   - timeline event count returned
   - missing evidence count when known
   - review verdict when known
   - latest action when known
3. evidence readiness:
   - lifecycle ready/not ready
   - lifecycle summary
   - missing evidence items when returned
   - blocker categories/reasons when returned
4. review evidence:
   - latest review verdict
   - review source and timestamp
   - review evidence strings when returned
5. timeline rows:
   - event id
   - timestamp
   - source
   - raw event type
   - human label when mapped
   - snippet or content preview
6. handoff/lesson rows when returned by search.

Optional but allowed:

1. `Datacore: Show Timeline & Evidence` command if needed for discoverability.
2. Collapsing/section headers for long event lists.
3. Event-type label maps with raw type preserved.

Not allowed:

1. raw log dumping with no grouping or labels
2. hidden polling loops
3. event write buttons
4. review/rework action buttons
5. code diff panels
6. apply/reject buttons

## Command scope

Existing commands must keep working:

```text
Datacore: Open Dashboard
Datacore: Show Status
Datacore: Connect to Runtime
Datacore: Create Task from Current File
Datacore: Create Task from Selection
Datacore: Refresh Tasks
Datacore: Show Task List
Datacore: Copy Task ID
Datacore: Show Worker Board
```

Add only if needed:

```text
Datacore: Show Timeline & Evidence
```

Do not add worker, review, rework, code-edit, local Runtime, Gateway, or MCP commands in this milestone.

## State and refresh behavior

Milestone 5 remains manual-refresh first.

Rules:

1. On activation, the extension may load task list and worker sessions once if `datacore.project` is configured.
2. Timeline/evidence loads only when a task is selected.
3. A user-triggered Refresh must reload connection, task list/detail, selected task team state, worker sessions, and selected task timeline/evidence.
4. Changing the task status filter may reload task list/detail and should preserve or clearly reset selected task/team/timeline state.
5. Creating a task should reload task list/detail and then load team state plus timeline/evidence for the created/selected task.
6. Do not add background polling, timers, exponential backoff, or auto-refresh loops.
7. Do not persist timeline/evidence state across VS Code reloads unless this is first documented as a design update.

## Error handling requirements

Milestone 5 must fail visibly and specifically:

1. missing Runtime URL -> reuse Milestone 1 not-configured state
2. invalid Runtime URL -> visible invalid-configuration state
3. missing `datacore.project` -> tell the user to set `datacore.project`
4. no selected task -> show "select a task to see timeline and evidence"; do not query search
5. 401/403 -> unauthorized, check `datacore.runtimeToken`
6. 422 -> show Runtime validation error details if available
7. network timeout -> unreachable state with path/timeout context
8. empty timeline search result -> show "No timeline events found for this task"
9. missing evidence fields -> show "not reported" or omit; never show a success-shaped fallback

No silent catches. No success-shaped fallbacks.

## Documentation requirements

Update documentation in the same implementation change.

Required:

1. Update `packages/vscode-extension/README.md` with Timeline & Evidence behavior, any new command, Runtime contracts, validation steps, and non-goals.
2. Update this instruction doc if implementation discovers a contract detail, constraint, or safer pattern that future developers must follow.
3. Update `docs/product/vscode-extension/design/roadmap.md` only if phase sequencing, scope, or done criteria change.
4. Update `docs/product/vscode-extension/design/worker-visibility.md` only if the worker visibility model changes.
5. Update `docs/product/vscode-extension/design/change-visibility-and-conflicts.md` only if code visibility or conflict design changes. Milestone 5 should not need this unless a blocker is found.
6. Update `docs/product/vscode-extension/design/audit-and-drift-checklist.md` only if the audit checklist itself needs a new rule.
7. Update `docs/documentation-map.md` only if a new active documentation file is added.
8. Create a formal implementation report at:

```text
docs/product/vscode-extension/reports/milestone-5-implementation-report.md
```

Do not create a competing design doc for timeline/evidence visibility. Update this instruction doc, the roadmap, or the relevant existing design doc instead.

The implementation report is an audit/evidence artifact, not a new authority doc. It does not need to be added to `docs/documentation-map.md` unless it becomes an active authority document.

The report must include:

1. summary of what was implemented
2. scope and non-goals
3. Runtime contracts used
4. files changed
5. request/response shapes relied on
6. UI behavior delivered
7. timeline/evidence mapping, including raw-to-human labels
8. error-handling behavior
9. definition-of-done compliance table
10. validation command results
11. manual `F5` results
12. judgment calls and deviations
13. known limitations or follow-ups
14. any Runtime event/task ids used for tracking
15. features intentionally not implemented

Every claim in the report must be cross-checkable against the code, docs, validation output, or Runtime event log.

Codex will audit the output. Write the report so Codex can verify each claim directly from source files, Runtime contracts, validation output, and event ids.

## Validation

Before coding:

```bash
cd packages/vscode-extension && bun run check
cd packages/vscode-extension && bun run compile
./scripts/check-docs.sh
```

After coding:

```bash
cd packages/vscode-extension && bun run check
cd packages/vscode-extension && bun run compile
./scripts/check-docs.sh
```

Audit greps to run after coding:

```bash
grep -rE "setInterval|startAutoRefresh|scheduleRefresh|refreshBackoffMs|2000|15000|1.25" packages/vscode-extension/src
grep -rn "services/runtime/src" packages/vscode-extension/src
grep -rnE "/api/v1/(tasks|task-team-state|worker-sessions|search|events)" packages/vscode-extension/src
grep -rnE "child_process|exec\\(|spawn\\(|wake_worker|claim|release|resume|review|rework|approve|complete|close" packages/vscode-extension/src
grep -rnE "diff|apply|reject|change.?set|conflict" packages/vscode-extension/src
```

Expected:

1. no polling/timer/backoff residue
2. no imports from `services/runtime/src`
3. Runtime paths declared only at the client boundary, with comments allowed
4. no shell execution, worker-control, or lifecycle-write command residue
5. no code-diff/change-set/apply/reject/conflict UI residue beyond comments or explicit non-goals

Manual `F5` validation:

1. Launch the Extension Development Host from `packages/vscode-extension/`.
2. Confirm Milestone 1 connection states still render correctly.
3. Set `datacore.project`.
4. Confirm the task list loads from Runtime.
5. Select a task and confirm task detail still uses Runtime fields.
6. Confirm Worker Board still loads selected-task team state and project worker sessions.
7. Confirm Timeline & Evidence loads only after selecting a task.
8. Confirm timeline rows show event id, timestamp, source, raw type, and preview.
9. Confirm evidence readiness/missing evidence/review evidence render when returned.
10. Use Refresh and confirm connection, task list/detail, Worker Board, and Timeline & Evidence reload.
11. Create a task from current file and confirm list/detail/team/timeline reload behavior is clear.
12. Create a task from selection and confirm list/detail/team/timeline reload behavior is clear.
13. Confirm no token is shown in UI or logs.
14. Confirm there are no worker-control, review/rework write, code-edit, code-diff, apply/reject, conflict, or auto-refresh controls.

## Definition of done

Milestone 5 is complete when:

1. `datacore.project` drives all timeline/evidence queries.
2. Selected task timeline comes from `GET /api/v1/search` with `retrieval=events` and `task_id=<selected task id>`, or another documented read-only Runtime HTTP contract if implementation discovers a better supported surface.
3. Timeline/evidence is not queried when no task is selected.
4. Event rows show human labels while preserving raw Runtime event type and event id.
5. Evidence readiness, missing evidence, blockers, latest action, latest review, review evidence, and handoff/lesson rows are visible when returned.
6. Manual refresh reloads connection, task list/detail, selected task team state, worker sessions, and selected task timeline/evidence.
7. Milestone 2/3/4 task create/list/detail/filter/copy/Worker Board behavior still works.
8. No code-change visibility, conflict detection, apply/reject controls, worker controls, direct Coordinator/Gateway calls, shell execution, MCP use, or backend-internal imports were added.
9. TypeScript check passes.
10. Compile passes.
11. Docs guard passes.
12. README and any changed instruction docs are updated.
13. Formal implementation report exists at `docs/product/vscode-extension/reports/milestone-5-implementation-report.md`.
14. Manual `F5` validation is recorded in the handoff/report, or explicitly marked pending with reason.

## Handoff requirement

The developer handoff must include:

1. files changed
2. Runtime contracts used
3. commands/settings changed
4. validation command results
5. manual `F5` results
6. docs updated
7. planned features intentionally not implemented
8. implementation report path
9. any design gaps found
10. Runtime event/task ids used for tracking, if any

If a Runtime task is created to track the work, link it to this instruction doc or a prior design/decision context. Do not create a bare `phase=implementation` work-tracking task with no design link, because the Coordinator may treat it as runnable worker work.

Prefer a `note` event for implementation handoff/evidence tracking unless a real Runtime task is intentionally needed.

## Implementation notes (Milestone 5)

Discovered during implementation; recorded so future milestones do not
relearn them:

1. **Search is preferred; `GET /api/v1/events` is documented but not wired.**
   The search contract has an explicit `task_id` filter; the events endpoint
   has none (project-level only), so it is strictly worse for a task
   timeline. The extension implements `GET /api/v1/search`
   (`retrieval=events`, `task_id=<selected task id>`, `q=<selected task id>`)
   only. No `/api/v1/events` path string is referenced in the source.
2. **Search `results[]` use camelCase `eventId`.** Unlike the snake_case
   event envelope, the search result fields are `eventId`, `project`,
   `source`, `type`, `content`, `timestamp`, `context?`, `rank`, `snippet`.
   The `read_model` wrapper field is not typed because the UI does not render
   it.
3. **FTS snippets contain `<mark>` markup.** Postgres full-text snippets wrap
   matched terms in `<mark>…</mark>`. The timeline strips that markup before
   the webview's HTML-escape, so the preview shows clean text without raw
   markup and without weakening the strict-CSP escaping.
4. **`TimelineController` is self-contained and re-fetches team state.** It
   fetches search (timeline + handoff/lesson/validation classification) and
   also calls the canonical `getTaskTeamState` client method for evidence
   readiness (lifecycle, missing evidence, review verdict + evidence, latest
   action). The Worker Board also fetches team state, so team state is read
   twice per refresh. This is a deliberate trade-off: it keeps the Timeline &
   Evidence section auditable from one controller and avoids mutating the
   audit-accepted Milestone 4 worker-board view-model. The *read* is still
   single-sourced — one `getTaskTeamState` method, one type, one guard.
5. **Two additive client-type fields.** `LifecycleBlocker.missing_evidence?`
   and `LatestReviewVerdict.evidence?` were added (present in the contract,
   unused by Milestone 4). The Milestone 4 mappers ignore them, so behavior
   is unchanged; the timeline mapper reads them.
6. **`applyHtml` was renamed to `setWebviewHtml`.** The Milestone 5 grep set
   adds `apply`, which matched the old helper name. The rename keeps the
   diff/apply/reject/conflict grep clean (it now matches only token-
   `rejected` error text).
7. **The worker-control / code-change greps match only read-only residue.**
   `review`/`rework`/`approve`/`complete`/`close` match read-only field
   names, status labels, the `task_review_verdict`/`task_complete` event-type
   labels, review-verdict rendering, the timeline `preview` field ("preview"
   contains the substring "review"), and two non-goals comments. A targeted
   grep for `child_process`/`exec(`/`spawn(`/`execSync`/`spawnSync`/
   `wake_worker` returns nothing: there is no shell or process execution and
   no worker-control call.
8. **Work tracking used a `note`, not a `task_start`.** Per the Milestone 2
   incident (a bare `phase=implementation` `task_start` was auto-dispatched
   by the Coordinator and a worker edited the working tree), Milestone 5 was
   recorded with a `note` event only.
9. **Endpoints were exercised read-only via the live MCP search surface.**
   The Runtime is not reachable over `localhost` curl in this environment
   (`HTTP 000`), but a live `search` (retrieval=events, task-scoped) returned
   the documented shape and real task-linked events, confirming field names.
   The HTTP request/response paths were otherwise verified against the
   canonical contract schemas; live exercise from the extension UI is part of
   the `F5` step.
