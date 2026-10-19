# Datacore VS Code Client Milestone 3 Chat-Linked Visibility Preview

Last updated: 2026-06-25

## Purpose

This is the design-stage preview for Milestone 3. It is written for a developer who knows nothing about Datacore and is readable without the prior conversation.

Milestone 3 adds read-only visibility that is directly linked to the Runtime task a chat prompt just created. This document defines the intended chat UI states only. It is a preview gate, not an implementation. No extension code is written in this task, and implementation may begin only after this preview is accepted.

## Product context for a fresh developer

Datacore is a local-first AI software lifecycle product. The Runtime is the source of truth for tasks, lifecycle state, assignment, and audit events. The VS Code client is a front door into that Runtime; it is not the Runtime, not a worker, and not a dashboard.

Milestone 2 already shipped and is the baseline:

1. A single chat view is the only product surface.
2. The header shows honest Runtime, project, identity, and memory/search state.
3. When no chat-response contract exists, the client says so and never fabricates an assistant answer.
4. A submitted prompt is recorded as an inspectable Runtime task through the published tasks contract (`POST /api/v1/tasks`), returning a `task_id` and `event_id`. Bounded selected text can be attached opt-in through `body.context.metadata`.

Milestone 3 adds, on top of that baseline:

1. The client remembers the `task_id`, `event_id`, and project of the task the current chat prompt created.
2. A chat-linked, read-only visibility card shows that one task's current Runtime state.
3. The state is fetched only through a published Runtime HTTP contract, scoped to that single task.
4. A manual "Refresh linked task" control re-fetches that state. There is no polling.

## Design principles for this milestone

1. Chat stays the only surface. No board, panel, dashboard, global task list, or mode selector is introduced.
2. Visibility is scoped to the chat-created task only. The client fetches exactly one task by its `task_id`; it never lists or browses other tasks.
3. Read-only only. The card displays state. It offers no edit, apply, reject, stage, revert, merge, claim, or wake action.
4. Honest states. Disconnected, auth failure, missing project, and "no data yet" are shown as distinct, visible states; none is disguised as the others, and the created `task_id` stays visible even when details cannot be fetched.
5. Event-driven, no polling. State is fetched on task creation, on explicit user refresh, and on the existing Runtime-status refresh (configuration change). There are no timers and no hidden polling.
6. The token value is never rendered or logged.

## Contract reality for linked-task visibility (verified)

Before proposing any Runtime-backed visibility, the published surfaces were inspected: `packages/runtime-contracts/src/runtime-http-paths.ts` and `packages/runtime-contracts/src/runtime-client-contracts.ts`. `services/runtime/src` was not inspected or depended upon.

Findings:

1. A published, per-task, read-only HTTP contract exists. `RUNTIME_TASK_TEAM_STATE_PATH` resolves to `/api/v1/task-team-state` and is fetched per task with `task_id` and `project` query parameters (`GET /api/v1/task-team-state?task_id=<id>&project=<project>`). It returns the state for one task, not a list.
2. Client-facing contract types exist for it. `runtime-client-contracts.ts` exports the wire shape `RuntimeTaskTeamStateResponse`, the UI-safe shape `RuntimeTaskTeamState`, and the mapper `mapRuntimeTaskTeamStateResponse`. The adapter can map wire to UI-safe at the boundary so UI code never sees raw HTTP fields.
3. The contract already carries every field this milestone needs: `task_id`, `project`, `status`, `phase`, `current_assigned_to`, `lease` (holder and expiry), `eligible_workers` (worker liveness: live, liveness state/reason, last heartbeat, registered, stale-after), `lifecycle_readiness` (ready flag and summary), `latest_action_request` (action, source, timestamp), `latest_review_verdict` (verdict, source, timestamp), and a one-line `summary`. The created `event_id` is not part of this contract; it is the value returned by task creation and kept in client state.
4. The same capability also exists as the MCP tool `get_task_team_state` and as a Coordinator-client request builder in `packages/runtime-client`. Both are out of bounds for this client: MCP calls and Coordinator/Gateway client usage are forbidden. The VS Code adapter therefore builds the request itself against the published `RUNTIME_TASK_TEAM_STATE_PATH` constant using the existing `getJson`/auth/URL helpers, and maps the response with the published mapper.

Conclusion: unlike Milestone 2 memory/search (which had no published front-door contract), chat-linked task visibility is genuinely shippable on the current published surface using only `RUNTIME_TASK_TEAM_STATE_PATH` and the published contract types. This is the narrowest contract that satisfies the milestone; `RUNTIME_WORKER_SESSIONS_PATH` is not needed because worker liveness is already included in `eligible_workers`, and `RUNTIME_TASKS_PATH` / `RUNTIME_TASKS_PREFIX` are not needed because the created `task_id` is kept from creation.

## Preview layout

The Milestone 3 view remains one chat panel. It keeps the Milestone 2 header, chips, attach control, transcript, composer, and disabled "Find prior similar work", and adds one chat-linked task visibility card with a manual refresh control.

```text
+----------------------------------------------------------+
| Datacore Chat                                            |
| Runtime: <status>        Project: <project/status>       |
| Identity: <token/auth status>                            |
| Memory/Search: <not supported | unavailable>             |
+----------------------------------------------------------+
| Context: [workspace] [active file] [selection]           |
|          [ Attach selection ]  (state-dependent)         |
+----------------------------------------------------------+
| Transcript                                               |
|   You: <prompt>                                          |
|   Datacore context: <what was/was not included>          |
|   Datacore runtime: <connection / no-chat-contract>      |
|   Datacore memory: <not used / not supported>            |
|   Datacore request: <task_id / event_id when created>    |
|   Datacore linked task: <visibility status>              |
+----------------------------------------------------------+
| Linked Runtime task (read-only)            [ Refresh ]   |
|   task_id: <id>     event_id: <id>     project: <name>   |
|   status: <status>           phase: <phase>             |
|   assignee: <agent or none>                             |
|   lease: <holder / expiry or none>                      |
|   workers: <live/total liveness summary>                |
|   lifecycle: <ready? + summary>                         |
|   latest review: <verdict / source / time, if present>  |
|   latest action: <action / source / time, if present>   |
+----------------------------------------------------------+
| Ask Datacore...                                   [Send] |
| [ Find prior similar work ]  (disabled - not supported)  |
+----------------------------------------------------------+
```

No global task list, second panel, board, dashboard, timeline/evidence panel, code-change view, or Plan/Agent selector appears. The card is read-only except for the manual "Refresh" control.

## State previews

### 1. No linked task yet

```text
Linked Runtime task (read-only)
  No linked Runtime task yet. Ask Datacore, and the task created from
  your prompt will appear here.
```

Before any prompt creates a task, the card has no task to show and says so. There is nothing to refresh.

### 2. Linked task just created, visibility loading

```text
Datacore request:
Recorded a Runtime request. Track it as task_id=dc-... (event_id=...).

Datacore linked task:
Fetching linked task state...

Linked Runtime task (read-only)                         [ Refresh ]
  task_id: dc-...     event_id: ...     project: my-project
  Fetching current state from the Runtime...
```

When a prompt creates a task, the client stores its `task_id`, `event_id`, and project, then fetches state once. The ids are shown immediately.

### 3. Linked task visibility populated (read-only)

```text
Linked Runtime task (read-only)                         [ Refresh ]
  task_id: dc-7f...    event_id: 019e...    project: my-project
  status: in_progress           phase: implementation
  assignee: claude-worker-01
  lease: claude-worker-01 (expires in ~6m)
  workers: 1 live / 2 eligible
  lifecycle: not ready - waiting on review evidence
  latest review: (none yet)
  latest action: continue - requested by coordinator (just now)
```

The mapped, UI-safe fields are shown read-only. Sample values are illustrative. There are no action buttons; the only control is Refresh.

### 4. Manual refresh

```text
Linked Runtime task (read-only)                         [ Refresh ]
  task_id: dc-7f...    project: my-project
  status: review                phase: review
  assignee: claude-reviewer-02
  ...
  Last refreshed on demand. This card does not auto-update.
```

"Refresh" re-fetches the same task's state on demand. The client never polls; the card updates only when the user refreshes (or when the task is created, or on the existing configuration-change refresh).

### 5. Linked task created but Runtime disconnected

```text
Datacore linked task:
Linked task state is unavailable because the Runtime is disconnected.

Linked Runtime task (read-only)                         [ Refresh ]
  task_id: dc-7f...    event_id: 019e...    project: my-project
  State unavailable: the Runtime is disconnected. The task id above is
  still valid; reconnect and refresh to view its state.
```

The created ids stay visible. The reason is explicit, and Refresh remains available.

### 6. Auth failure

```text
Linked Runtime task (read-only)                         [ Refresh ]
  task_id: dc-7f...    project: my-project
  State unavailable: the Runtime rejected the configured token. Update
  datacore.runtimeToken, then refresh.
```

An auth failure is shown as an auth-specific message, never disguised as "no data".

### 7. Missing project

```text
Linked Runtime task (read-only)                         [ Refresh ]
  task_id: dc-7f...
  State unavailable: set datacore.project to view linked task state.
```

### 8. Contract returns no data for the task

```text
Linked Runtime task (read-only)                         [ Refresh ]
  task_id: dc-7f...    project: my-project
  The Runtime has no team state for this task yet. Refresh after the
  Runtime has begun processing it.
```

When the published contract returns no state for the task, the card shows an honest empty state rather than fabricating fields.

### Transcript entry kind

A distinct "Datacore linked task" transcript entry reports linked-task visibility status (fetching, updated, unavailable, auth, or no-data). Like the context, runtime, memory, and request entries, it is visually distinct and is never presented as an assistant answer.

## Exclusion checklist

This preview intentionally excludes:

1. global task list
2. dashboard
3. Mission Control
4. standalone task board
5. standalone worker board
6. timeline/evidence panel
7. code-change UI
8. Plan or Agent mode selector
9. apply/reject/stage/revert/merge behavior (and any claim/wake/edit action)
10. shell execution
11. hidden polling or refresh timers
12. fake assistant answers
13. fake worker/task/evidence results
14. persisting task state in VS Code storage

## Next implementation scope (after this preview is accepted)

The following is concrete enough to implement without guessing:

1. Linked-task reference state: when a chat prompt creates a task, store a single in-memory reference `{ taskId, eventId, project }`. Replace it when a new task is created. Do not persist it in VS Code storage.
2. Adapter method: add `getLinkedTaskVisibility({ taskId, project })` under `clients/vscode-extension/src/runtime/`. Build `GET RUNTIME_TASK_TEAM_STATE_PATH?task_id=<id>&project=<project>` with the existing `getJson`, token handling, and URL construction; map the wire response with `mapRuntimeTaskTeamStateResponse` into a UI-safe client-local view type; return typed outcomes (`ok`, `unauthorized`, `missing-project`, `unreachable`, `not-found`/no-data, `error`). UI code stays ignorant of raw HTTP shapes. No Coordinator/Gateway client, no MCP, no `services/runtime/src`.
3. UI: render a read-only "Linked Runtime task" card with the fields above and a single "Refresh linked task" control, plus a distinct `linked-task-status` transcript entry. Keep one chat panel.
4. Refresh rules: fetch on task creation, on explicit refresh, and on the existing configuration-change Runtime refresh if that path already runs. No polling, no timers.
5. Errors/auth: keep errors typed and visible; never return empty success-shaped data. Disconnected keeps the ids visible; auth failure is auth-specific; missing project is project-specific; no-data is an honest empty state.
6. Token values are never rendered or logged.

## Acceptance rule

This preview is acceptable only if Chat remains the only product surface; visibility is read-only and scoped to the single chat-created task (fetched by `task_id`, never a global list or board); state is fetched only through the published `RUNTIME_TASK_TEAM_STATE_PATH` contract and its published mapper over HTTP (no MCP, Coordinator, Gateway, worker-supervisor, or `services/runtime/src`); disconnected, auth, missing-project, and no-data states are honest and keep the created ids visible; the token value is never rendered or logged; an explicit exclusion checklist is present; and the next implementation scope is clear enough to execute. Implementation may begin only after this preview is accepted as the Milestone 3 UI direction. Any implementation that adds a dashboard, a global task list or board, an edit/apply/claim/wake control, hidden polling, or fabricated task/worker state fails the preview gate.
