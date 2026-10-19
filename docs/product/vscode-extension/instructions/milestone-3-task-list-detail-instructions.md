# Datacore for VS Code Milestone 3 Instructions

Last updated: 2026-06-24

## Development rule

Follow **roadmap -> milestone design -> implementation -> validation**.

Before writing code, read:

1. `docs/product/vscode-extension/design/roadmap.md`
2. `docs/product/vscode-extension/design/audit-and-drift-checklist.md`
3. `docs/product/vscode-extension/instructions/milestone-2-task-status-instructions.md`
4. `docs/product/vscode-extension/reports/milestone-2-implementation-report.md`
5. `docs/product/vscode-extension/design/worker-visibility.md`
6. `docs/product/vscode-extension/design/change-visibility-and-conflicts.md`
7. this milestone instruction doc

Implement only the Milestone 3 scope in this document. Do not add worker launch/control buttons, code-change visibility, automatic code edits, chat behavior, local Runtime start/stop, direct Coordinator/Gateway calls, or backend-internal imports.

If implementation reveals a missing design decision, update the relevant Markdown doc first, then implement the documented behavior.

## Audit verdict on Milestone 2

Milestone 2 is implemented and statically validated. The implementation report records the facts and remaining manual checks:

```text
docs/product/vscode-extension/reports/milestone-2-implementation-report.md
```

Before starting Milestone 3, verify the current baseline still passes:

```bash
cd packages/vscode-extension && bun run check
./scripts/check-docs.sh
```

Milestone 2 open verification remains a human `F5` Extension Development Host check for create-from-file and create-from-selection. If that check has not been completed yet, do it before or during Milestone 3 and record the result in the README or the implementation report follow-up.

## Purpose of Milestone 3

Turn the single tracked-task status from Milestone 2 into a small Runtime-backed task list and task-detail view.

User outcome:

> The user can open Datacore in VS Code, see recent tasks for the configured project, select a task, and inspect its Runtime-derived details without reading raw Runtime logs.

This completes the task visibility MVP slice from the roadmap. It is still not the worker board, evidence panel, review/rework UI, memory search UI, or code-change visibility feature.

## In scope

Milestone 3 must deliver:

1. Recent task list for the configured `datacore.project`.
2. Task detail rendering for a selected task.
3. Filters for task status, with safe defaults.
4. Manual refresh that reloads both the task list and selected task detail from Runtime.
5. Preservation of Milestone 2 create-from-file and create-from-selection behavior.
6. Clear empty, loading, error, unauthorized, and validation states.
7. Documentation updates and validation evidence.

## Non-goals

Do not implement:

1. worker board or worker cards
2. worker start/stop/claim controls
3. automatic code edits
4. code diff visibility
5. multi-worker conflict resolution
6. review/rework controls
7. evidence timeline
8. memory search
9. local Runtime installer/start/stop helper
10. SecretStorage migration
11. marketplace packaging
12. direct Coordinator, Gateway, worker supervisor, or shell-script calls

These are future milestones and must be designed separately.

## Required architecture

Continue the Milestone 1 and Milestone 2 pattern:

1. All Runtime HTTP calls stay in `src/datacore-client.ts` or a small client module imported by it.
2. UI surfaces render Runtime task views; they do not own task truth.
3. Task list and task detail state may be cached in memory only for display, but every refresh must re-read Runtime.
4. Do not import implementation files from `services/runtime/src`.
5. Do not call Coordinator, Gateway, worker supervisors, local shell scripts, or MCP.
6. Keep task path and response types isolated at the Runtime-client boundary so generated contract types can replace local types later.
7. Preserve the Rust-ready contract-first boundary. This milestone adds no Rust code.

## Runtime API to use

Use Runtime HTTP only:

```text
GET /api/v1/tasks
```

Milestone 2 task creation already uses:

```text
POST /api/v1/tasks
```

Do not add new write APIs in Milestone 3.

Canonical contract anchors:

```text
services/runtime/contracts/http/openapi.yaml
packages/runtime-contracts/src/runtime-http-paths.ts
packages/runtime-client/src/coordinator.ts
```

### List recent tasks

Query by explicit project:

```text
GET /api/v1/tasks?project=<project>&status=<status>&limit=<limit>
```

Requirements:

1. `project` comes from `datacore.project`.
2. If `datacore.project` is empty, show a clear empty/configuration state and do not query Runtime.
3. Default `status` should be `all`, unless the UI explicitly lets the user choose another status.
4. Default `limit` should be small and named in code, for example `DEFAULT_TASK_LIST_LIMIT = 25`.
5. Do not silently query an unknown/default project.

### Read selected task detail

Use the same list endpoint filtered by `task_id`:

```text
GET /api/v1/tasks?project=<project>&task_id=<task_id>&status=all
```

Requirements:

1. The selected task detail must be derived from the Runtime response.
2. If the task no longer appears, show a clear "not found in Runtime listing" state.
3. Preserve raw Runtime fields such as `task_id`, `status`, `phase`, `task_type`, `assigned_to`, `created_at`, `updated_at`, and `event_count` when present.
4. Human labels may be shown, but raw status must remain visible.

## UI scope

Extend the existing dashboard/activity-bar webview. Keep the UI simple and auditable.

Required sections:

1. **Connection** - existing Milestone 1 status.
2. **Project** - configured `datacore.project`.
3. **Task List** - recent tasks for the project.
4. **Task Detail** - selected task details.
5. **Actions** - create task from current file, create task from selection, refresh.

Task list row fields:

1. task id
2. summary
3. status label plus raw status
4. assigned worker if present
5. updated time

Task detail fields:

1. task id
2. summary
3. project
4. status label plus raw status
5. phase
6. task type
7. assigned worker if present
8. created time
9. updated time
10. event count

Optional but allowed:

1. status filter control
2. copy task id action
3. open Runtime task URL only if a documented URL exists

Not allowed:

1. worker control buttons
2. complete/block/rework/review buttons
3. code diff panels
4. auto-apply buttons
5. hidden polling loops

## Command scope

Existing commands must keep working:

```text
Datacore: Open Dashboard
Datacore: Show Status
Datacore: Connect to Runtime
Datacore: Create Task from Current File
Datacore: Create Task from Selection
Datacore: Refresh Tasks
```

Add only if needed:

```text
Datacore: Show Task List
Datacore: Copy Task ID
```

Do not add worker, review, rework, code-edit, local Runtime, Gateway, or MCP commands in this milestone.

## State and refresh behavior

Milestone 3 remains manual-refresh first.

Rules:

1. On activation, the extension may load the task list once if `datacore.project` is configured.
2. A user-triggered Refresh must reload connection, task list, and selected task detail.
3. Creating a task should add/select the created task only after reading Runtime.
4. Do not add background polling, timers, exponential backoff, or auto-refresh loops in this milestone.
5. Do not persist task list state across VS Code reloads unless this is first documented as a design update.

The Milestone 2 incident showed that hidden polling can drift from the design. Keep refresh visible and user-driven.

## Error handling requirements

Milestone 3 must fail visibly and specifically:

1. missing Runtime URL -> reuse Milestone 1 not-configured state
2. invalid Runtime URL -> visible invalid-configuration state
3. missing `datacore.project` -> tell the user to set `datacore.project`
4. 401/403 -> unauthorized, check `datacore.runtimeToken`
5. 422 -> show Runtime validation error details if available
6. network timeout -> unreachable state
7. empty task list -> show "No tasks found for this project/filter"
8. selected task missing from filtered Runtime response -> show "Task not found in Runtime listing"

No silent catches. No success-shaped fallbacks.

## Documentation requirements

Update documentation in the same implementation change.

Required:

1. Update `packages/vscode-extension/README.md` with the task list/detail behavior, commands, settings, and validation steps.
2. Update this instruction doc if implementation discovers a contract detail, constraint, or safer pattern that future developers must follow.
3. Update `docs/product/vscode-extension/design/roadmap.md` only if phase sequencing, scope, or done criteria change.
4. Update `docs/product/vscode-extension/design/audit-and-drift-checklist.md` only if the audit checklist itself needs a new rule.
5. Update `docs/documentation-map.md` only if a new active documentation file is added.
6. Create a formal implementation report at:

```text
docs/product/vscode-extension/reports/milestone-3-implementation-report.md
```

Do not create a competing design doc for task list/detail. Update this instruction doc or the roadmap instead.

The implementation report is an audit/evidence artifact, not a new authority doc. It does not need to be added to `docs/documentation-map.md` unless it becomes an active authority document.

The report must include:

1. summary of what was implemented
2. scope and non-goals
3. Runtime contracts used
4. files changed
5. request/response shapes relied on
6. UI behavior delivered
7. error-handling behavior
8. definition-of-done compliance table
9. validation command results
10. manual `F5` results
11. judgment calls and deviations
12. known limitations or follow-ups
13. any Runtime event/task ids used for tracking
14. features intentionally not implemented

Every claim in the report must be cross-checkable against the code, docs, validation output, or Runtime event log.

## Validation

Before coding:

```bash
cd packages/vscode-extension && bun run check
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
grep -rn "/api/v1/tasks" packages/vscode-extension/src
```

Expected:

1. no polling/timer/backoff residue
2. no imports from `services/runtime/src`
3. task path declared only at the client boundary, with comments allowed

Manual `F5` validation:

1. Launch the Extension Development Host from `packages/vscode-extension/`.
2. Confirm Milestone 1 connection states still render correctly.
3. Set `datacore.project`.
4. Confirm the task list loads from Runtime.
5. Create a task from current file and confirm it appears in the task list.
6. Create a task from selection and confirm it appears in the task list.
7. Select a task and confirm task detail uses Runtime fields.
8. Change the status filter, if implemented, and confirm refresh behavior is clear.
9. Confirm no token is shown in UI or logs.

## Definition of done

Milestone 3 is complete when:

1. `datacore.project` drives all task list/detail queries.
2. The dashboard/activity-bar view shows recent Runtime tasks for the project.
3. A selected task detail view shows Runtime-derived fields.
4. Manual refresh reloads Runtime task list/detail state.
5. Milestone 2 create-from-file and create-from-selection still work.
6. No worker controls, code-change visibility, direct Coordinator/Gateway calls, shell execution, MCP use, or backend-internal imports were added.
7. TypeScript check passes.
8. Compile passes.
9. Docs guard passes.
10. README and any changed instruction docs are updated.
11. Manual `F5` validation is recorded in the handoff.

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

If a Runtime task is created to track the work, link it to this instruction doc or a prior design/decision context. Do not create a bare `phase=implementation` work-tracking task with no design link, because the Coordinator may treat it as runnable worker work.

## Implementation notes (Milestone 3)

Discovered during implementation; recorded so future milestones do not relearn them:

1. **No client change was needed for list or detail.** The Milestone 2
   client method `DatacoreClient.listTasks({ project, taskId?, status?, limit? })`
   already serves both the list query (`?project=&status=&limit=`) and the
   detail query (`?project=&task_id=&status=all`). Milestone 3 added no new
   client methods and no new write APIs; only the view-model
   (`TaskController` → `TaskBoardView`) and the webview changed.
2. **Detail is fetched with `status=all`.** Selecting a task always queries
   `?project=&task_id=&status=all` so the detail resolves even when the list
   status filter would exclude that task. If the id is absent from the
   response, the UI shows "Task <id> not found in Runtime listing."
3. **Status filter values mirror the contract.** `ALLOWED_STATUS_FILTERS`
   in `src/tasks.ts` matches the `status` query enum in
   `services/runtime/contracts/http/openapi.yaml` (`all`, `active`,
   `created`, `assigned`, `in_progress`, `blocked`, `rework`, `completed`,
   `failed`). The default is `all` and the default list size is the named
   constant `DEFAULT_TASK_LIST_LIMIT = 25`.
4. **The `services/runtime/src` audit grep matches a comment, not an
   import.** `src/datacore-client.ts` carries a comment naming the
   prohibited path so the boundary rule is visible at the call site; there
   is no such import. Treat a single comment match as expected.
5. **Work tracking used a `note`, not a `task_start`.** Per the Milestone 2
   incident (a bare `phase=implementation` `task_start` was auto-dispatched
   by the Coordinator and a worker edited the working tree), Milestone 3 was
   recorded with a `note` event only. Do not open a runnable tracking task
   for extension implementation work.
