# Datacore for VS Code Milestone 4 Instructions

Last updated: 2026-06-24

## Development rule

Follow **roadmap -> milestone design -> implementation -> validation -> implementation report**.

Before writing code, read:

1. `docs/product/vscode-extension/design/roadmap.md`
2. `docs/product/vscode-extension/design/audit-and-drift-checklist.md`
3. `docs/product/vscode-extension/design/worker-visibility.md`
4. `docs/product/vscode-extension/design/change-visibility-and-conflicts.md`
5. `docs/product/vscode-extension/instructions/milestone-3-task-list-detail-instructions.md`
6. `docs/product/vscode-extension/reports/milestone-3-implementation-report.md`
7. this milestone instruction doc

Implement only the Milestone 4 scope in this document. Do not add worker launch/control buttons, review/rework controls, code-change visibility, automatic code edits, chat behavior, local Runtime start/stop, direct Coordinator/Gateway calls, shell execution, MCP calls, or backend-internal imports.

If implementation reveals a missing design decision, update the relevant Markdown design or instruction doc first, then implement the documented behavior.

## Audit verdict on Milestone 3

Milestone 3 is audit-accepted for code and docs. The remaining open item is manual VS Code `F5` visual validation of the rendered UI.

The implementation report records the facts:

```text
docs/product/vscode-extension/reports/milestone-3-implementation-report.md
```

Before starting Milestone 4, verify the current baseline still passes:

```bash
cd packages/vscode-extension && bun run check
cd packages/vscode-extension && bun run compile
./scripts/check-docs.sh
```

If the Milestone 3 `F5` check has not been completed, run it before or during Milestone 4 and record the result in the Milestone 4 handoff/report. Do not mark Milestone 4 fully done without recording the current `F5` status.

## Purpose of Milestone 4

Add the first **worker visibility** slice on top of the Milestone 3 task list/detail view.

User outcome:

> The user can select a task and see who is assigned, which eligible workers are live/stale/not live, whether the task is blocked or ready for the next lifecycle step, and the latest worker-session snapshots for the configured project.

This is a visibility-only worker board slice. It does not start, stop, claim, wake, resume, or control workers.

## In scope

Milestone 4 must deliver:

1. A Worker Board / Team State section in the existing Datacore dashboard.
2. Per-selected-task team state from Runtime:
   - current assigned worker
   - lease/claim summary when present
   - eligible workers
   - worker liveness state
   - wake readiness
   - lifecycle readiness and blockers
   - latest action request when present
   - latest review verdict summary when present
3. Project-level worker-session snapshots from Runtime:
   - owner agent
   - tool
   - state
   - task id when present
   - opened/last-used/updated times
   - resume supported flag
4. Human-friendly worker labels for live/stale/not-live states, while preserving raw Runtime states.
5. Manual refresh that reloads connection, task list/detail, selected task team state, and worker sessions.
6. Clear empty, loading, error, unauthorized, validation, and not-found states.
7. Preservation of Milestone 2/3 task creation, task list, task detail, status filter, refresh, and copy-task-id behavior.
8. Documentation updates and validation evidence.

## Non-goals

Do not implement:

1. worker start/stop/claim/release/wake controls
2. worker resume controls
3. review, rework, approve, complete, block, or close controls
4. code diff visibility
5. code change sets
6. multi-worker conflict resolution
7. automatic code edits
8. evidence timeline or raw event drill-down beyond fields already returned by the Milestone 4 Runtime responses
9. memory search
10. local Runtime installer/start/stop helper
11. SecretStorage migration
12. marketplace packaging
13. direct Coordinator, Gateway, worker supervisor, shell-script, or MCP calls
14. background polling, timers, exponential backoff, or auto-refresh loops

These are future milestones and must be designed separately.

## Required architecture

Continue the Milestone 1-3 pattern:

1. All Runtime HTTP calls stay in `src/datacore-client.ts` or a small client module imported by it.
2. UI surfaces render Runtime worker/team/session views; they do not own worker truth.
3. Worker/team/session state may be cached in memory only for display, but every refresh must re-read Runtime.
4. Do not import implementation files from `services/runtime/src`.
5. Do not call Coordinator, Gateway, worker supervisors, local shell scripts, or MCP.
6. Keep paths and response types isolated at the Runtime-client boundary so generated contract types can replace local types later.
7. Preserve the Rust-ready contract-first boundary. Future Rust worker supervision must be able to emit the same Runtime-compatible state without a new VS Code UI model.

## Runtime APIs to use

Use Runtime HTTP only.

Existing Milestone 3 APIs remain in use:

```text
GET /api/v1/tasks
POST /api/v1/tasks
```

Milestone 4 may add these read-only Runtime APIs:

```text
GET /api/v1/task-team-state?project=<project>&task_id=<task_id>
GET /api/v1/worker-sessions?project=<project>&limit=<limit>
```

Do not add new write APIs in Milestone 4.

Canonical contract anchors:

```text
services/runtime/contracts/http/openapi.yaml
services/runtime/contracts/http/task-team-state-response.json
services/runtime/contracts/http/worker-sessions-response.json
packages/runtime-contracts/src/runtime-http-paths.ts
packages/runtime-contracts/src/runtime-client-contracts.ts
```

### Read selected task team state

Query by explicit project and selected task:

```text
GET /api/v1/task-team-state?project=<project>&task_id=<task_id>
```

Requirements:

1. `project` comes from `datacore.project`.
2. `task_id` comes from the selected task in the Runtime-backed task list/detail view.
3. If no task is selected, show a clear "select a task to see team state" message and do not query team state.
4. If `datacore.project` is empty, show a configuration state and do not query Runtime.
5. Preserve raw Runtime fields such as `current_assigned_to`, `liveness_state`, `wake_readiness.state`, lifecycle blocker `category`, lease claimant/expires fields, latest action `action`, and latest review `verdict` when present.
6. Human labels may be shown, but raw states must remain visible.
7. A `404` for the selected task should show a clear "task team state not found" message without clearing the task list.

### Read worker sessions

Query by explicit project:

```text
GET /api/v1/worker-sessions?project=<project>&limit=<limit>
```

Requirements:

1. `project` comes from `datacore.project`.
2. Default `limit` should be small and named in code, for example `DEFAULT_WORKER_SESSION_LIMIT = 50`.
3. If `datacore.project` is empty, show a configuration state and do not query Runtime.
4. Treat the response as latest Runtime-owned snapshots; do not infer hidden worker truth from logs or local processes.
5. Preserve raw `state` (`active`, `stale`, `closed`) and show a human label beside it.

## UI scope

Extend the existing dashboard/activity-bar webview. Keep the UI simple and auditable.

Required sections after Milestone 4:

1. **Connection** - existing Milestone 1 status.
2. **Project** - configured `datacore.project`.
3. **Task List** - existing Milestone 3 recent tasks for the project.
4. **Task Detail** - existing Milestone 3 selected task details.
5. **Worker Board** - new project worker-session snapshots and selected-task team state.
6. **Actions** - create task from current file, create task from selection, refresh.

Worker Board must show:

1. selected task id, or "select a task"
2. current assigned worker, or "unassigned"
3. lease claimant and expiry when present
4. wake readiness state plus raw state
5. lifecycle readiness summary and blocker count
6. blocker categories/reasons when present
7. eligible worker rows:
   - agent id
   - live/not live
   - liveness label plus raw `liveness_state`
   - last heartbeat when present
   - launcher/CLI/model when present
8. worker-session rows:
   - owner agent
   - tool
   - state label plus raw `state`
   - task id if present
   - last used / updated time
   - resume supported

Optional but allowed:

1. `Datacore: Show Worker Board` command if needed for discoverability.
2. Collapsing/section headers for long worker lists.

Not allowed:

1. worker control buttons
2. wake/claim/release/resume buttons
3. complete/block/rework/review buttons
4. code diff panels
5. auto-apply buttons
6. hidden polling loops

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
```

Add only if needed:

```text
Datacore: Show Worker Board
```

Do not add worker, review, rework, code-edit, local Runtime, Gateway, or MCP commands in this milestone.

## State and refresh behavior

Milestone 4 remains manual-refresh first.

Rules:

1. On activation, the extension may load worker sessions once if `datacore.project` is configured.
2. Team state loads only when a task is selected.
3. A user-triggered Refresh must reload connection, task list, selected detail, selected task team state, and worker sessions.
4. Changing the task status filter may reload task list/detail and should preserve or clearly reset selected task/team state.
5. Creating a task should reload task list/detail and then load team state for the created/selected task.
6. Do not add background polling, timers, exponential backoff, or auto-refresh loops.
7. Do not persist worker/session state across VS Code reloads unless this is first documented as a design update.

## Error handling requirements

Milestone 4 must fail visibly and specifically:

1. missing Runtime URL -> reuse Milestone 1 not-configured state
2. invalid Runtime URL -> visible invalid-configuration state
3. missing `datacore.project` -> tell the user to set `datacore.project`
4. no selected task -> show "select a task to see team state"; do not query task-team-state
5. 401/403 -> unauthorized, check `datacore.runtimeToken`
6. 404 from task-team-state -> selected task team state not found
7. 422 -> show Runtime validation error details if available
8. network timeout -> unreachable state with path/timeout context
9. empty eligible-worker list -> show "No eligible workers reported for this task"
10. empty worker-session list -> show "No worker sessions found for this project"

No silent catches. No success-shaped fallbacks.

## Documentation requirements

Update documentation in the same implementation change.

Required:

1. Update `packages/vscode-extension/README.md` with the Worker Board behavior, any new command, Runtime contracts, validation steps, and non-goals.
2. Update this instruction doc if implementation discovers a contract detail, constraint, or safer pattern that future developers must follow.
3. Update `docs/product/vscode-extension/design/roadmap.md` only if phase sequencing, scope, or done criteria change.
4. Update `docs/product/vscode-extension/design/worker-visibility.md` only if the worker visibility model changes.
5. Update `docs/product/vscode-extension/design/audit-and-drift-checklist.md` only if the audit checklist itself needs a new rule.
6. Update `docs/documentation-map.md` only if a new active documentation file is added.
7. Create a formal implementation report at:

```text
docs/product/vscode-extension/reports/milestone-4-implementation-report.md
```

Do not create a competing design doc for worker visibility. Update this instruction doc, the roadmap, or `design/worker-visibility.md` instead.

The implementation report is an audit/evidence artifact, not a new authority doc. It does not need to be added to `docs/documentation-map.md` unless it becomes an active authority document.

The report must include:

1. summary of what was implemented
2. scope and non-goals
3. Runtime contracts used
4. files changed
5. request/response shapes relied on
6. UI behavior delivered
7. worker/team-state mapping, including raw-to-human labels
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
grep -rnE "/api/v1/(tasks|task-team-state|worker-sessions)" packages/vscode-extension/src
grep -rnE "child_process|exec\\(|spawn\\(|wake_worker|claim|release|resume" packages/vscode-extension/src
```

Expected:

1. no polling/timer/backoff residue
2. no imports from `services/runtime/src`
3. Runtime paths declared only at the client boundary, with comments allowed
4. no shell execution or worker-control command residue

Manual `F5` validation:

1. Launch the Extension Development Host from `packages/vscode-extension/`.
2. Confirm Milestone 1 connection states still render correctly.
3. Set `datacore.project`.
4. Confirm the task list loads from Runtime.
5. Select a task and confirm task detail still uses Runtime fields.
6. Confirm Worker Board loads selected-task team state.
7. Confirm eligible workers show liveness labels plus raw states.
8. Confirm worker sessions show project-level snapshots.
9. Use Refresh and confirm connection, task list/detail, team state, and worker sessions reload.
10. Create a task from current file and confirm the list/detail/team state reload behavior is clear.
11. Create a task from selection and confirm the list/detail/team state reload behavior is clear.
12. Confirm no token is shown in UI or logs.
13. Confirm there are no worker-control, review/rework, code-edit, or auto-refresh controls.

## Definition of done

Milestone 4 is complete when:

1. `datacore.project` drives all worker-session and task-team-state queries.
2. Selected task team state comes from `GET /api/v1/task-team-state`.
3. Project worker sessions come from `GET /api/v1/worker-sessions`.
4. Worker liveness/session states show human labels while preserving raw Runtime states.
5. Lifecycle readiness, wake readiness, blockers, lease, latest action, and latest review summaries are visible when returned.
6. Manual refresh reloads connection, task list/detail, selected task team state, and worker sessions.
7. Milestone 2/3 task create/list/detail/filter/copy behavior still works.
8. No worker controls, code-change visibility, direct Coordinator/Gateway calls, shell execution, MCP use, or backend-internal imports were added.
9. TypeScript check passes.
10. Compile passes.
11. Docs guard passes.
12. README and any changed instruction docs are updated.
13. Formal implementation report exists at `docs/product/vscode-extension/reports/milestone-4-implementation-report.md`.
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

## Implementation notes (Milestone 4)

Discovered during implementation; recorded so future milestones do not
relearn them:

1. **`task-team-state` requires `task_id`; `project` is optional.** Per
   `openapi.yaml`, `GET /api/v1/task-team-state` has `task_id` as a required
   query parameter and `project` as optional. The extension sends both
   (`project` from `datacore.project`, `task_id` from the selected task) and
   never queries team state when no task is selected.
2. **404 is handled without a new error kind.** `getTaskTeamState` maps a
   404 to the existing `http-error` kind (`httpStatus: 404`); the
   `WorkerBoardController` checks for that specific status and renders "Task
   team state not found" without clearing the task list, per the spec.
3. **Raw enum fields are typed as `string`.** `liveness_state`,
   `wake_readiness.state`, session `state`, blocker `category`, action, and
   verdict are typed as `string` (not string-literal unions) so a new
   Runtime value renders raw rather than failing the type guard. The UI maps
   known values to labels with a raw fallback and always shows the raw value.
4. **The worker-control audit grep matches read-only field names.**
   `grep -rnE "…|claim|release|resume"` matches `claimant_agent_id` / lease
   `claimant` / `claimed_at` and `resume_supported` / `resumeSupported`
   (read-only fields the spec requires rendering) and one comment in
   `worker-board.ts` stating those controls are not implemented. `release`
   appears only in that comment — no `released_at` or `last_resumed_at` field
   is typed locally, since neither is rendered. There is no `child_process`,
   `exec(`, `spawn(`, or `wake_worker`.
5. **A separate `WorkerBoardController` owns worker visibility.** The
   `TaskController` remains the single owner of the selected task id; the
   worker board is told that id (via `selectTask` and via `refresh(id)`) and
   re-reads the Runtime on every refresh. This keeps task selection
   single-sourced while separating worker/team rendering from task rendering.
6. **`describeClientError` is shared.** It was extracted to
   `src/runtime-errors.ts` and both `TaskController` and
   `WorkerBoardController` import it, so there is one error vocabulary and no
   duplicate implementation.
7. **Work tracking used a `note`, not a `task_start`.** Per the Milestone 2
   incident (a bare `phase=implementation` `task_start` was auto-dispatched
   by the Coordinator and a worker edited the working tree), Milestone 4 was
   recorded with a `note` event only.
8. **The two new endpoints were not exercised headlessly.** In this
   environment the Runtime is not reachable over `localhost` curl
   (`HTTP 000`) and no MCP wrapper for `task-team-state`/`worker-sessions`
   was available, so request/response shapes were verified against the
   canonical contract schemas and the live exercise is part of the `F5`
   step.
