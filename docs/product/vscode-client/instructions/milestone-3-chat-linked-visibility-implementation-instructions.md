# Datacore VS Code Client Milestone 3 Chat-Linked Visibility Implementation Instructions

Last updated: 2026-06-25

## Purpose

Implement the first Milestone 3 visibility slice for the chat-only VS Code client.

Milestone 3 adds read-only visibility that is directly linked to chat-created Runtime work. It must not introduce a standalone dashboard, Mission Control, task board, worker board, timeline/evidence panel, code-change UI, Plan mode, Agent mode, or edit/apply controls.

## Gate

Milestone 3 changes UI. Per the roadmap, implementation must start only after an accepted Milestone 3 preview exists.

Expected preview path:

```text
docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
```

If that preview does not exist, stop and create/request the preview first. Do not implement from this instruction alone.

## Baseline

Continue from the completed Milestone 2 client:

```text
clients/vscode-extension/
docs/product/vscode-client/reports/milestone-2-implementation-report.md
docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md
```

Milestone 2 already provides:

1. one chat webview
2. Runtime health/readiness/auth status
3. no-chat-contract messaging
4. task-backed prompt fallback through `POST /api/v1/tasks`
5. bounded opt-in selected-text attachment through `body.context.metadata`
6. honest memory/search unavailable/not-supported status
7. distinct transcript entry kinds so Runtime requests are never presented as assistant answers

## Required read order

1. `docs/product/vscode-client/design/product-architecture.md`
2. `docs/product/vscode-client/design/roadmap.md`
3. `docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md`
4. this instruction doc
5. `docs/product/vscode-client/reports/milestone-2-implementation-report.md`
6. `clients/vscode-extension/README.md`
7. current source under:
   - `clients/vscode-extension/src/chat/`
   - `clients/vscode-extension/src/runtime/`
   - `clients/vscode-extension/src/shared/`
8. published contract surfaces:
   - `packages/runtime-contracts/src/runtime-http-paths.ts`
   - `packages/runtime-contracts/src/runtime-client-contracts.ts`

Do not read or import `services/runtime/src` as an implementation dependency.

## Implementation goal

Add chat-linked, read-only visibility for the Runtime request/task created by a chat prompt.

The smallest acceptable slice:

1. When a chat prompt creates a Runtime task, keep the created `task_id`, `event_id`, and project in client state.
2. Render a chat-linked visibility card or transcript section for that created task.
3. Fetch read-only task/team/lifecycle state through published Runtime HTTP contracts only.
4. Show a concise status summary in the chat flow.
5. Provide manual refresh for that linked task state.
6. Keep all visibility scoped to the chat-created task; do not show a global task list or board.

## Allowed Runtime contracts

Use only published Runtime HTTP contract constants and shared contract types from `packages/runtime-contracts`.

Allowed candidates:

```text
RUNTIME_TASKS_PATH
RUNTIME_TASKS_PREFIX
RUNTIME_TASK_TEAM_STATE_PATH
RUNTIME_WORKER_SESSIONS_PATH
```

Use the narrowest contract needed by the accepted preview. Prefer `RUNTIME_TASK_TEAM_STATE_PATH` if it already provides assignment, lease, lifecycle readiness, worker liveness, latest action, and latest review verdict for a specific task. Use `RUNTIME_TASKS_PATH` only for task list/detail fallback needed to resolve the chat-created task.

Do not invent endpoints. Do not call MCP. Do not call Coordinator, Gateway, worker supervisors, or service internals.

## UI requirements

Keep one chat panel.

Allowed:

1. A chat-linked task visibility card for the task created from the current prompt.
2. A manual "Refresh linked task" control.
3. Read-only fields such as:
   - task id
   - event id
   - project
   - status
   - phase
   - current assignee
   - lease holder / expiry
   - worker liveness summary
   - lifecycle readiness summary
   - latest review verdict summary, if present
   - latest action request summary, if present
4. Honest empty/unavailable states when the Runtime is disconnected, auth fails, project is missing, or the contract does not return data.

Forbidden:

1. global task list
2. dashboard
3. Mission Control
4. standalone task board
5. standalone worker board
6. timeline/evidence panel
7. code-change UI
8. Plan or Agent selector
9. apply/reject/stage/revert/merge behavior
10. shell execution
11. hidden polling/timers
12. fake assistant answers
13. fake worker/task/evidence results

## State and refresh rules

1. Store only the current chat-linked task reference in memory.
2. Do not persist task state in VS Code storage in this milestone.
3. Do not poll.
4. Refresh only on:
   - task creation
   - explicit user refresh
   - configuration change, if the existing Runtime status refresh path already runs
5. If the linked task refresh fails, show a visible read-only error in the chat-linked card or transcript.
6. If auth fails, show an auth-specific message; do not hide it as "no data".
7. Token values must never be rendered or logged.

## Runtime adapter rules

Keep Runtime HTTP access under:

```text
clients/vscode-extension/src/runtime/
```

Recommended shape:

1. Add a client-local type for the minimal linked-task visibility view.
2. Add a Runtime adapter method such as `getLinkedTaskVisibility(...)`.
3. Map Runtime response shapes into UI-safe view data at the adapter boundary.
4. Keep UI code ignorant of raw HTTP response details.
5. Reuse existing `getJson`, `postJson`, auth handling, URL construction, and config helpers where possible.
6. Keep errors typed and visible; do not silently return empty success-shaped data.

## Chat/transcript rules

The transcript must distinguish:

1. user prompt
2. context status
3. Runtime status
4. memory status
5. Runtime request status
6. linked task visibility status

Do not present linked task visibility as an assistant answer.

If a task is created but visibility cannot be fetched, keep the created task id visible and explain why details are unavailable.

## Report requirement

Create:

```text
docs/product/vscode-client/reports/milestone-3-implementation-report.md
```

The report must include:

1. link to the accepted Milestone 3 preview
2. whether implementation matches the preview
3. exact Runtime contracts used
4. UI behavior and states added
5. source layout changes
6. state/refresh behavior
7. error/auth behavior
8. validation results
9. manual F5 status
10. audit grep results
11. confirmation that no dashboard/Mission Control/board/timeline/evidence/code-change/edit surfaces were added

## Validation

Run:

```bash
cd clients/vscode-extension && bun run check
cd clients/vscode-extension && rm -rf out && bun run compile
./scripts/check-docs.sh
```

Run audit greps over `clients/vscode-extension/src` and explain benign matches:

```bash
rg -n "services/runtime/src|child_process|exec\\(|spawn\\(|execSync|spawnSync" clients/vscode-extension/src
rg -n "mcp|coordinator|gateway|worker.?supervisor" clients/vscode-extension/src
rg -n "Mission Control|dashboard|worker board|task board|timeline|evidence|code-change" clients/vscode-extension/src
rg -n "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" clients/vscode-extension/src
rg -n "setInterval|startAutoRefresh|scheduleRefresh|poll" clients/vscode-extension/src
rg -n "/search|/memory|/chat|/conversation|stream" clients/vscode-extension/src
```

For Milestone 3, also audit that no global list/board behavior was added:

```bash
rg -n "all tasks|task list|task board|worker board|dashboard|Mission Control" clients/vscode-extension/src
```

## Required output

Return:

1. implementation summary
2. exact Runtime contracts used
3. linked-task UI states added
4. validation results
5. report path
6. any manual F5 or live Runtime limitation

