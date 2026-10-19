# Datacore for VS Code

This is the fresh Datacore VS Code client. It starts from the long-term product shape:

```text
clients/vscode-extension/
```

Chat is the UX for this fresh client milestone. Do not add dashboard or Mission Control surfaces until a later chat-driven design explicitly calls for them.

## Current milestone

Milestone 3 adds chat-linked, read-only visibility for the Runtime task a chat prompt creates. It keeps one chat panel and adds no dashboard, global task list, or board.

On top of Milestone 2 (one chat panel, honest Runtime/identity/memory status, the task-backed prompt fallback through `POST /api/v1/tasks`, and bounded opt-in selected-text attachment), this milestone adds:

- a single in-memory reference to the task created by the current chat prompt (`task_id`, `event_id`, project); only the current chat-linked task is tracked, and nothing is persisted
- a read-only "Linked Runtime task" card and a distinct linked-task transcript entry, scoped to that one task
- read-only fields fetched through the published task-team-state contract (`GET /api/v1/task-team-state?task_id=<id>&project=<project>`), mapped with `mapRuntimeTaskTeamStateResponse`: status, phase, assignee, lease holder/expiry, worker liveness, lifecycle readiness, latest review verdict, latest action request, and summary
- a manual "Refresh linked task" control; state is fetched only on task creation, on explicit refresh, and on the existing configuration-change refresh, with no polling and no timers
- honest disconnected, auth-failure, missing-project, and no-data states that keep the created `task_id` visible and never fabricate task or worker state

The client never fabricates an assistant answer, never renders or logs the token value, and adds no dashboard, Mission Control, global task list, task board, worker board, timeline/evidence panel, code-change UI, or edit/apply/claim/wake controls.

## Development

From the repo root:

```bash
bun run install:workspace
```

Then:

```bash
cd clients/vscode-extension
bun run check
bun run compile
```

Open `clients/vscode-extension` in VS Code and press `F5` to launch the Extension Development Host.

## Product boundaries

Allowed in this client:

- VS Code UI
- Runtime configuration/status display
- published Runtime contracts in future milestones

Forbidden until explicitly designed:

- direct service internals
- direct component control-plane calls
- shell execution
- hidden refresh loops
- code edit/apply/reject flows
