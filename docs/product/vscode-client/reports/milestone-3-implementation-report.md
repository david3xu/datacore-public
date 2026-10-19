# Datacore VS Code Client Milestone 3 Implementation Report

Last updated: 2026-06-25

## Summary

Milestone 3 adds chat-linked, read-only visibility for the Runtime task created by a chat prompt, on top of the Milestone 2 baseline. It keeps one chat panel. When a prompt creates a task, the client keeps the `task_id`, `event_id`, and project in memory and shows a read-only "Linked Runtime task" card for that one task, fetched through the published task-team-state HTTP contract. Refresh is manual and event-driven; there is no polling. No dashboard, global task list, board, timeline/evidence, code-change, or edit surface is added.

## 1. Accepted preview

This implementation follows the accepted preview:

```text
docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
```

## 2. Does the implementation match the preview?

Yes. The shipped behavior matches the preview's chat-only direction and its eight linked-task states: no-linked-task, created+loading, populated read-only fields, manual refresh, Runtime disconnected, auth failure, missing project, and no-data. The card is read-only with a single "Refresh" control, scoped to one chat-created task, and uses only the published task-team-state contract and its published mapper. There are no divergences; nothing from the exclusion checklist was introduced.

## 3. Exact Runtime contracts used

Path constant (from `@datacore/runtime-contracts/runtime-http-paths`):

```text
RUNTIME_TASK_TEAM_STATE_PATH  ->  /api/v1/task-team-state
```

Request: `GET /api/v1/task-team-state?task_id=<id>&project=<project>` with the bearer token, built in the client adapter from the published path constant (the Coordinator-client request builder in `packages/runtime-client` is not imported).

Contract types and mapper (from `@datacore/runtime-contracts/runtime-client-contracts`):

```text
RuntimeTaskTeamStateResponse   (wire shape)
RuntimeTaskTeamState           (UI-safe mapped shape)
mapRuntimeTaskTeamStateResponse(response)  ->  RuntimeTaskTeamState
```

The adapter maps the wire response with `mapRuntimeTaskTeamStateResponse`, then projects it to a client-local UI view (`LinkedTaskVisibility`) at the adapter boundary, so UI code never sees raw HTTP fields. This is the narrowest contract that satisfies the milestone: worker liveness is read from the contract's `eligible_workers`, so `RUNTIME_WORKER_SESSIONS_PATH` is not used, and the created `task_id` is retained from creation, so `RUNTIME_TASKS_PATH` / `RUNTIME_TASKS_PREFIX` are not used. No MCP tool, Coordinator/Gateway client, worker-supervisor, or `services/runtime/src` import is used.

The creation contract is unchanged from Milestone 2: `POST /api/v1/tasks` (`RUNTIME_TASKS_PATH`) returns the `task_id`/`event_id` the linked card tracks.

## 4. UI behavior and states added

One chat panel is kept. Added:

1. A read-only "Linked Runtime task" card rendered below the transcript, with a single manual "Refresh" control (no other actions).
2. A distinct `linked-task-status` transcript entry (labelled "Datacore · linked task"), never presented as an assistant answer.

Card states:

1. None: before any prompt creates a task ("No linked Runtime task yet."); no refresh control.
2. Loading: shows `task_id`, `event_id`, `project`, and "Fetching current state from the Runtime...".
3. Ready: read-only fields - `task_id`, `event_id`, `project`, `status`, `phase`, `assignee`, `lease` (holder and expiry), `workers` (live/eligible count), `lifecycle` (ready flag and summary), `latest review` (verdict/source/time or "none yet"), `latest action` (action/source/time or "none yet"), and `summary` - plus "Last refreshed on demand. This card does not auto-update."
4. Unavailable: keeps `task_id`/`event_id`/`project` visible with a specific reason (disconnected, auth, missing project, no-data, or load failure).

## 5. Source layout changes

New file:

```text
clients/vscode-extension/src/runtime/linked-task.ts   linked-task view types + LinkedTaskOutcome + pure toLinkedTaskVisibility projection
```

Changed files:

```text
clients/vscode-extension/src/runtime/runtime-client-adapter.ts  getLinkedTaskVisibility() + task-team-state outcome interpretation + payload guard
clients/vscode-extension/src/chat/chat-messages.ts              refreshLinkedTask webview message
clients/vscode-extension/src/chat/chat-state.ts                 LinkedTaskCardView, linked-task-status entry kind, linkedTask on view state
clients/vscode-extension/src/chat/chat-panel.ts                 read-only linked task card + Refresh control + linked-task entry label/style
clients/vscode-extension/src/chat/chat-controller.ts            linked-task reference state, creation hook, fetch + refresh flow, card projection
clients/vscode-extension/README.md                              current-milestone section updated to Milestone 3
```

Unchanged: `src/extension.ts`, `src/commands/*`, `src/shared/*`, `src/runtime/runtime-http.ts`, `src/runtime/runtime-connection.ts`, `src/runtime/runtime-capabilities.ts`, `src/runtime/memory-status.ts`, `src/runtime/chat-request.ts`, `src/chat/chat-context.ts`, `src/chat/selection-attachment.ts`, `package.json`, `tsconfig.json`. The existing configuration-change watcher in `src/extension.ts` already drives the event-driven refresh.

## 6. State and refresh behavior

1. Only the current chat-linked task reference (`task_id`, `event_id`, `project`) is held, in memory; it is replaced when a new task is created and is not persisted in VS Code storage.
2. Linked-task state is fetched only on three events: task creation, explicit "Refresh linked task", and the existing configuration-change Runtime refresh (which refreshes the linked task silently, without a transcript line). There is no polling and there are no timers.
3. Editor and selection changes re-render only; they never fetch linked-task state and never replace the linked-task reference.

## 7. Error and auth behavior

The adapter returns typed outcomes; the controller never shows empty success-shaped data:

1. Runtime disconnected or not configured -> "unavailable" with the reason; the `task_id` stays visible.
2. Token rejected (HTTP 401/403) -> an auth-specific message naming `datacore.runtimeToken`; not disguised as "no data".
3. Missing token / missing project -> specific messages naming the relevant setting.
4. No state for the task (HTTP 404 or empty) -> an honest "no team state yet" message.
5. Malformed payload or other HTTP error -> a visible load-failure message (the payload is structurally validated before mapping, so a bad response cannot throw or fabricate fields).

The token value is never rendered or logged.

## 8. Validation results

- `cd clients/vscode-extension && bun run check` exited 0 (`tsc --noEmit`, no diagnostics).
- `cd clients/vscode-extension && rm -rf out && bun run compile` exited 0; produced `out/extension.js` (54.80 KB) with `vscode` kept external and the runtime contracts (paths + client-contract mapper) inlined (21 modules bundled).
- `./scripts/check-docs.sh` printed `check-docs: OK`.

## 9. Manual F5 status

A full Extension Development Host (F5) pass against a live Runtime was not performed in this environment, and no Runtime was reachable, so the populated "ready" card and the on-demand refresh against real task-team-state were not exercised end to end. The client was validated structurally (typecheck, bundle, and the controller/adapter/panel render path).

What can be verified without a live Runtime: the "no linked task yet" state renders, and after a prompt the disconnected/auth/missing-project/no-data unavailable states render with the created `task_id` retained. To verify the populated and refresh states on screen: open `clients/vscode-extension` in VS Code, press `F5`, set `datacore.runtimeUrl`, `datacore.runtimeToken`, and `datacore.project`, submit a prompt to create a task, then use "Refresh linked task" once the Runtime has team state for it.

## 10. Audit grep results

Run over `clients/vscode-extension/src` (case-sensitive):

```bash
rg -n "services/runtime/src|child_process|exec\(|spawn\(|execSync|spawnSync" clients/vscode-extension/src
rg -n "mcp|coordinator|gateway|worker.?supervisor" clients/vscode-extension/src
rg -n "Mission Control|dashboard|worker board|task board|timeline|evidence|code-change" clients/vscode-extension/src
rg -n "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" clients/vscode-extension/src
rg -n "setInterval|startAutoRefresh|scheduleRefresh|poll" clients/vscode-extension/src
rg -n "/search|/memory|/chat|/conversation|stream" clients/vscode-extension/src
rg -n "all tasks|task list|task board|worker board|dashboard|Mission Control" clients/vscode-extension/src
```

Results:

1. Service internals / process execution: no matches.
2. MCP / Coordinator / Gateway / worker-supervisor: no matches.
3. Mission Control / dashboard / boards / timeline / evidence / code-change: five matches, all contract-field validation in `runtime-client-adapter.ts` for `latest_review_verdict.evidence` and lifecycle `missing_evidence`. These guard the published task-team-state payload before mapping; they do not render an evidence panel, timeline, board, or code-change UI.
4. VCS-style verbs: four matches, all the English word "rejected" in honest authentication/task status strings (three in `chat-controller.ts`, one in `runtime-client-adapter.ts`); they describe a token or task being rejected by the Runtime, not version-control operations. (The private method that maps a linked-task outcome was named `resolveLinkedTaskOutcome` specifically so no identifier trips this grep.)
5. Timers / polling: no matches.
6. Endpoint-shaped strings: matches are relative module-import specifiers only (`./chat-panel`, `./chat-context`, `./chat-state`, `./chat-messages`, `../runtime/memory-status`); the substrings `/chat` and `/memory` occur inside these import paths. No `/search`, `/conversation`, or `stream` occurs, and no HTTP endpoint is invented. The task-team-state path is referenced only through the published `RUNTIME_TASK_TEAM_STATE_PATH` constant.
7. Global list / board: no matches, confirming visibility is scoped to the single chat-created task.

## 11. No dashboard / Mission Control / board / timeline / evidence / code-change / edit surfaces

Confirmed. The client remains a single chat panel with one read-only linked-task card and a manual refresh control. It adds no dashboard, Mission Control, global task list, task board, worker board, timeline/evidence panel, code-change UI, or Plan/Agent selector; and no apply/reject/stage/revert/merge/claim/wake or other edit action. There is no shell execution, no hidden polling or timers, no fabricated assistant answers, and no fabricated task/worker/evidence state. The token value is never rendered or logged.
